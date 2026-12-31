import * as assert from "node:assert/strict";
import test from "node:test";
import {getEntryCatalogChildren} from "./catalog";
import {
    isValidEntryOrder,
    mergeEntryOrder,
    mergeEntryOrderPreservingUnknown,
    moveEntryOrder,
    reorderEntrySlots,
    resolveEntryOrder,
    resolveEntryOrderWithBoundaryDefaults,
} from "./order";

test("new OCR actions merge into saved image menus while retaining plugin slots and valid separators", () => {
    const entries = getEntryCatalogChildren("inline.image.ocr");
    const defaults = entries.map(item => item.key);
    const saved = ["copyOCRText", "plugin:example:item", "ocrResult", "separator_reOCR", "reOCR"];
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved, undefined, separators);
    assert.deepEqual(merged, ["copyOCRText", "plugin:example:item", "clearOCRText", "ocrResult", "separator_reOCR", "reOCR", "reAIOCR"]);
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
    assert.equal(isValidEntryOrder(merged, separators), true);
});

test("super block creation merges into saved menu orders and preserves plugin slots", () => {
    const groups: Array<[string, string[]]> = [
        ["gutter.single.superBlock", ["prependSuperBlockColumn", "prependSuperBlockChild", "appendSuperBlockColumn", "appendSuperBlockChild"]],
        ["gutter.single", ["createSuperBlockLeft", "createSuperBlockRight"]],
        ["editor.slash.menu", ["horizontalSuperBlock", "verticalSuperBlock"]],
    ];
    groups.forEach(([path, added]) => {
        const entries = getEntryCatalogChildren(path);
        const defaults = entries.map(item => item.key);
        const saved = defaults.filter(key => !added.includes(key)).reverse();
        saved.splice(1, 0, "plugin:example:item");
        const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
        assert.deepEqual(merged.filter(key => !added.includes(key)), saved);
        added.forEach(key => {
            assert.equal(merged.filter(item => item === key).length, 1);
            assert.equal(entries.find(item => item.key === key).simple, true);
        });
        const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
        const resolved = resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators);
        assert.equal(resolved.includes("plugin:example:item"), true);
        assert.equal(separators.has(resolved[0]), false);
        assert.equal(separators.has(resolved[resolved.length - 1]), false);
        resolved.forEach((key, index) => {
            assert.equal(separators.has(key) && separators.has(resolved[index + 1]), false);
        });
    });
});

test("document tree duplication merges into saved orders and retains plugin slots", () => {
    const entries = getEntryCatalogChildren("docTree.document.copy");
    const defaults = entries.map(item => item.key);
    const saved = defaults.filter(key => key !== "duplicateTree");
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    assert.deepEqual(merged.filter(key => key !== "duplicateTree"), saved);
    assert.equal(merged[merged.indexOf("duplicate") + 1], "duplicateTree");
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
    assert.deepEqual(resolveEntryOrder(["duplicate", "duplicateTree"], merged, separators),
        ["duplicate", "duplicateTree"]);
});

test("entry order keeps custom order and inserts new entries by their default neighbors", () => {
    assert.deepEqual(mergeEntryOrder(["a", "new", "b", "c"], ["c", "a", "b"]), ["c", "a", "new", "b"]);
});

test("database calendar view merges into saved slash orders and preserves plugin slots", () => {
    const entries = getEntryCatalogChildren("editor.slash.menu");
    const defaults = entries.map(item => item.key);
    const saved = defaults.filter(key => key !== "databaseCalendarView");
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    assert.deepEqual(merged.filter(key => key !== "databaseCalendarView"), saved);
    assert.equal(merged[merged.indexOf("databaseKanbanView") + 1], "databaseCalendarView");
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
    assert.deepEqual(resolveEntryOrder(["databaseCalendarView", "databaseListView"], merged, separators),
        ["databaseListView", "databaseCalendarView"]);
    assert.equal(entries.find(item => item.key === "databaseCalendarView").simple, true);
});

test("database list view merges into saved slash orders and preserves plugin slots", () => {
    const entries = getEntryCatalogChildren("editor.slash.menu");
    const defaults = entries.map(item => item.key);
    const saved = defaults.filter(key => key !== "databaseListView");
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    assert.deepEqual(merged.filter(key => key !== "databaseListView"), saved);
    assert.equal(merged[merged.indexOf("databaseTableView") + 1], "databaseListView");
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
    assert.deepEqual(resolveEntryOrder(["databaseTableView", "databaseListView"], merged, separators),
        ["databaseTableView", "databaseListView"]);
});

test("retired database map entry stays hidden without changing saved slash or plugin order", () => {
    const entries = getEntryCatalogChildren("editor.slash.menu");
    const defaults = entries.map(item => item.key);
    const saved = [...defaults];
    saved.splice(saved.indexOf("databaseCalendarView") + 1, 0, "databaseMapView", "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    assert.equal(defaults.includes("databaseMapView"), false);
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators),
        saved.filter(key => key !== "databaseMapView"));
});

test("custom task status merges into saved list menus without moving existing entries", () => {
    const entries = getEntryCatalogChildren("gutter.single.listBlock");
    const defaults = entries.map(item => item.key);
    const saved = ["appendListItem", "listMindmap", "plugin:example:item", "orderedListStart", "continueListNumbering",
        "separator_numbering", "prependListItem"];
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    const added = ["taskStatusTodo", "taskStatusInProgress", "taskStatusDone", "taskStatusCanceled", "customTaskStatus", "separator_taskStatus"];
    assert.deepEqual(merged.filter(key => !added.includes(key)), saved);
    assert.deepEqual(merged.slice(merged.indexOf("taskStatusTodo"), merged.indexOf("orderedListStart")), added);
    assert.deepEqual(resolveEntryOrder(["customTaskStatus", "prependListItem", "appendListItem", "plugin:example:item"],
        merged, new Set(["separator_numbering"])), ["appendListItem", "plugin:example:item", "customTaskStatus", "prependListItem"]);
});

test("remove list merges into saved conversion menus and preserves plugin slots", () => {
    for (const path of ["gutter.single.turnInto", "gutter.multi.turnInto"]) {
        const entries = getEntryCatalogChildren(path);
        const defaults = entries.map(item => item.key);
        const saved = defaults.filter(key => key !== "removeList").reverse();
        saved.splice(1, 0, "plugin:example:item");
        const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
        assert.deepEqual(merged.filter(key => key !== "removeList"), saved);
        assert.equal(merged[merged.indexOf("heading6") + 1], "removeList");
        const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
        assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
        assert.deepEqual(resolveEntryOrder(["paragraph", "removeList"], merged, separators), ["removeList", "paragraph"]);
    }
});

test("recursive remove list merges without changing saved actions or plugin slots", () => {
    for (const root of ["gutter.single", "gutter.multi"]) {
        const defaults = getEntryCatalogChildren(`${root}.turnInto.includeSublists`).map(item => item.key);
        const saved = ["recursiveParagraph", "plugin:example:item", "recursiveList", "recursiveOrderedList", "recursiveCheck"];
        const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
        assert.deepEqual(merged.filter(key => key !== "recursiveRemoveList"), saved);
        assert.equal(merged[1], "plugin:example:item");
        assert.equal(merged[merged.indexOf("recursiveList") - 1], "recursiveRemoveList");
        assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, new Set()), merged);
    }
});

test("list mind map view merges into conversion menus and preserves plugin slots", () => {
    const entries = getEntryCatalogChildren("gutter.single.turnInto");
    const defaults = entries.map(item => item.key);
    const saved = defaults.filter(key => key !== "listMindmap");
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    assert.deepEqual(merged.filter(key => key !== "listMindmap"), saved);
    assert.equal(merged[1], "plugin:example:item");
    assert.equal(merged[merged.indexOf("check") + 1], "listMindmap");
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
    assert.deepEqual(resolveEntryOrder(["list", "check", "listMindmap"], merged, separators),
        ["list", "check", "listMindmap"]);
});

test("definition conversion submenus preserve custom order and plugin slots", () => {
    for (const id of ["defBlock", "defBlockChildren"]) {
        const entries = getEntryCatalogChildren(`inline.ref.turnInto.${id}`);
        const defaults = entries.map(item => item.key);
        assert.deepEqual(mergeEntryOrder(defaults, []), ["originalToRef", "originalToEmbed"]);
        const saved = ["originalToEmbed", "plugin:example:item", "originalToRef"];
        const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
        assert.deepEqual(merged, saved);
        assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, new Set()), saved);
    }
});

test("missing menu actions merge into saved orders while preserving plugin slots", () => {
    [
        {path: "gutter.single.table", added: ["insertTableHeaderRow"]},
        {path: "inline.text", added: ["insertTableHeaderRow"]},
        {path: "gutter.single.table", added: ["cancelMerged", "transposeTable", "pinTableHeaderColumn", "unpinTableHeaderColumn"]},
        {path: "inline.text.more", added: ["cancelMerged", "pinTableHeaderColumn", "unpinTableHeaderColumn"]},
        {path: "inline.image", added: ["openBy"]},
        {path: "inline.tag", added: ["ref", "preBlockRef", "convertToRegularTag"]},
        {path: "inline.ref.turnInto", added: ["tagReference"]},
        {path: "gutter.single.copy", added: ["copyMirror"]},
        {path: "gutter.single.blockEmbed", added: ["refPopover", "embedHeadingLevel", "embedBlockBreadcrumbParentPath"]},
        {path: "gutter.single.blockEmbed", added: ["separator_conversion", "convertToBlocks", "convertToReferences"]},
        {path: "gutter.single.blockEmbed.embedBlockBreadcrumb", added: ["enable", "disable", "default"]},
        {path: "gutter.single.blockEmbed.embedBlockBreadcrumbParentPath", added: ["enable", "disable", "default"]},
    ].forEach(({path, added}) => {
        const entries = getEntryCatalogChildren(path);
        const defaults = entries.map(item => item.key);
        const saved = defaults.filter(key => !added.includes(key));
        saved.splice(2, 0, "plugin:example:item");
        const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
        assert.equal(merged.indexOf("plugin:example:item"), saved.indexOf("plugin:example:item"));
        assert.deepEqual(merged.filter(key => !added.includes(key) && key !== "plugin:example:item"),
            saved.filter(key => key !== "plugin:example:item"));
        added.forEach(key => assert.ok(merged.includes(key)));
        const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
        assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
    });
});

test("entry order inserts the code block Tab setting before the existing code options", () => {
    assert.deepEqual(mergeEntryOrder(
        ["md29", "md31", "md2", "md27", "saveCodeBlockAsFile"],
        ["saveCodeBlockAsFile", "md27", "md31", "md2"],
    ), ["saveCodeBlockAsFile", "md27", "md29", "md31", "md2"]);
});

test("entry order inserts document sorting after attributes in existing profiles", () => {
    assert.deepEqual(mergeEntryOrder(
        ["rename", "attr", "sort", "riffCard", "search"],
        ["search", "rename", "attr", "riffCard"],
    ), ["search", "rename", "attr", "sort", "riffCard"]);
});

test("pin entries merge into document menus without moving existing plugin slots", () => {
    const entries = getEntryCatalogChildren("docTree.document");
    const defaults = entries.map(item => item.key);
    const saved = defaults.filter(key => !["pinDoc", "unpinDoc"].includes(key));
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    assert.deepEqual(merged.filter(key => !["pinDoc", "unpinDoc"].includes(key)), saved);
    assert.deepEqual(merged.slice(merged.indexOf("attr"), merged.indexOf("sort") + 1), ["attr", "pinDoc", "unpinDoc", "sort"]);
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
});

test("notebook pin actions merge into saved menus and preserve plugin slots", () => {
    const entries = getEntryCatalogChildren("docTree.notebook");
    const defaults = entries.map(item => item.key);
    const saved = defaults.filter(key => !["pinDoc", "unpinDoc"].includes(key));
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    assert.deepEqual(merged.filter(key => !["pinDoc", "unpinDoc"].includes(key)), saved);
    assert.deepEqual(merged.slice(merged.indexOf("config"), merged.indexOf("sort") + 1),
        ["config", "pinDoc", "unpinDoc", "sort"]);
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);
});

test("removed pinned area switch is not rendered while plugin slots are preserved", () => {
    const entries = getEntryCatalogChildren("docTree.panel");
    const defaults = entries.map(item => item.key);
    const saved = [...defaults, "pinnedDocs"];
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    assert.deepEqual(merged.filter(key => key !== "pinnedDocs" && key !== "plugin:example:item"),
        saved.filter(key => key !== "pinnedDocs" && key !== "plugin:example:item"));
    assert.equal(merged[1], "plugin:example:item");
    const rendered = resolveEntryOrder([...defaults, "plugin:example:item"], merged, new Set<string>());
    assert.deepEqual(rendered, saved.filter(key => key !== "pinnedDocs"));
});

test("multi-document pin actions merge without losing plugin slots or separators", () => {
    const entries = getEntryCatalogChildren("docTree.multi");
    const defaults = entries.map(item => item.key);
    const saved = defaults.filter(key => key !== "pinDoc" && key !== "unpinDoc");
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    const separators = new Set(entries.filter(item => item.type === "separator").map(item => item.key));
    const rendered = resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators);
    assert.equal(rendered[1], "plugin:example:item");
    assert.deepEqual(rendered.slice(rendered.indexOf("delete"), rendered.indexOf("separator_1") + 1),
        ["delete", "pinDoc", "unpinDoc", "separator_1"]);
    assert.deepEqual(rendered.filter(key => key !== "pinDoc" && key !== "unpinDoc"), saved);
});

test("entry order ignores unknown and duplicate keys", () => {
    assert.deepEqual(mergeEntryOrder(["a", "b", "c"], ["missing", "c", "c", "a"]), ["c", "a", "b"]);
});

test("tab task action merges into saved layout menus while preserving plugin slots", () => {
    const defaults = getEntryCatalogChildren("gutter.single.tabs").map(item => item.key);
    const saved = ["tabsPositionLeft", "plugin:example:item", "tabsPositionTop"];
    const separators = new Set(["separator_tabsTask"]);
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved, undefined, separators);
    assert.deepEqual(merged.filter(key => key !== "tabsTask" && key !== "separator_tabsTask" && key !== "tabsPositionWrap"), saved);
    assert.deepEqual(merged, ["tabsPositionLeft", "plugin:example:item", "tabsPositionWrap", "separator_tabsTask", "tabsTask", "tabsPositionTop"]);
    assert.deepEqual(resolveEntryOrder(merged, merged, separators), merged);
});

test("tab task separator merges into existing task menus with valid placement", () => {
    const defaults = getEntryCatalogChildren("gutter.single.tabs").map(item => item.key);
    const separators = new Set(["separator_tabsTask"]);
    const merged = mergeEntryOrderPreservingUnknown(defaults,
        ["tabsPositionTop", "plugin:example:item", "tabsPositionLeft", "tabsTask"], undefined, separators);
    assert.deepEqual(merged.filter(key => key !== "separator_tabsTask" && key !== "tabsPositionWrap"),
        ["tabsPositionTop", "plugin:example:item", "tabsPositionLeft", "tabsTask"]);
    assert.notEqual(merged[0], "separator_tabsTask");
    assert.notEqual(merged[merged.length - 1], "separator_tabsTask");
});

test("tab conversion merges into saved block menus without moving plugin slots", () => {
    const entries = getEntryCatalogChildren("gutter.single.turnInto");
    const defaults = entries.map(item => item.key);
    const saved = defaults.filter(key => key !== "tabs");
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    assert.deepEqual(merged.filter(key => key !== "tabs"), saved);
    assert.equal(merged[1], "plugin:example:item");
    assert.equal(merged[merged.indexOf("tabs") + 1], "superBlock");
});

test("document tree profiles merge sibling creation while preserving custom order and plugin slots", () => {
    const entries = getEntryCatalogChildren("docTree.document");
    const defaults = entries.map((item) => item.key);
    const separators = new Set(entries.filter((item) => item.type === "separator").map((item) => item.key));
    const saved = defaults.filter((key) => key !== "newSiblingDoc");
    saved.splice(0, 3, "newDocBelow", "openDocument", "newDocAbove");
    saved.splice(1, 0, "plugin:example:item");
    const merged = mergeEntryOrderPreservingUnknown(defaults, saved);
    assert.deepEqual(merged.filter((key) => key !== "newSiblingDoc"), saved);
    assert.equal(merged[1], "plugin:example:item");
    assert.equal(merged[merged.indexOf("newDocBelow") + 2], "newSiblingDoc");
    assert.deepEqual(resolveEntryOrder([...defaults, "plugin:example:item"], merged, separators), merged);

    const visible = ["newSiblingDoc", "plugin:example:item", "separator_1", "copy"].map((key) => ({key}));
    assert.deepEqual(reorderEntrySlots(visible, defaults, (item) => item.key), visible);
});

test("entry order can preserve an unknown plugin key and its slot", () => {
    assert.deepEqual(mergeEntryOrderPreservingUnknown(
        ["a", "b", "c"],
        ["c", "plugin.disabled", "a", "b"],
    ), ["c", "plugin.disabled", "a", "b"]);
});

test("entry order preserves the first slot of a duplicate unknown key", () => {
    assert.deepEqual(mergeEntryOrderPreservingUnknown(
        ["a", "b"],
        ["a", "plugin.disabled", "plugin.disabled", "b"],
    ), ["a", "plugin.disabled", "b"]);
});

test("entry order inserts a new known key by default neighbors while preserving unknown slots", () => {
    assert.deepEqual(mergeEntryOrderPreservingUnknown(
        ["a", "new", "b", "c"],
        ["c", "plugin.disabled", "a", "b"],
    ), ["c", "plugin.disabled", "a", "new", "b"]);
});

test("entry order applies a known reorder while preserving unknown slots", () => {
    assert.deepEqual(mergeEntryOrderPreservingUnknown(
        ["a", "b", "c"],
        ["a", "plugin.disabled", "b", "c"],
        ["c", "a", "b"],
    ), ["c", "plugin.disabled", "a", "b"]);
});

test("entry order remains valid when a disabled plugin and its separator return", () => {
    const knownOrder = ["a", "separator_1", "b", "c"];
    const savedOrder = ["plugin:name:item", "a", "separator_6", "b", "separator_1", "c"];
    const separators = new Set(["separator_1", "separator_6"]);
    const merged = mergeEntryOrderPreservingUnknown(
        ["a", "b", "separator_1", "c"],
        savedOrder,
        knownOrder,
        separators,
    );
    assert.deepEqual(merged.filter((key) => knownOrder.includes(key)), knownOrder);
    assert.deepEqual(merged.filter((key) => !knownOrder.includes(key)), ["plugin:name:item", "separator_6"]);
    assert.deepEqual(resolveEntryOrder(
        ["a", "b", "separator_1", "c", "separator_6", "plugin:name:item"],
        merged,
        separators,
    ), merged);
});

test("entry order preserves a disabled plugin-provided separator", () => {
    const knownOrder = ["a", "separator_1", "b", "c"];
    const pluginSeparator = "plugin-separator:name:group";
    const savedOrder = ["plugin:name:item", "a", pluginSeparator, "b", "separator_1", "c"];
    const separators = new Set(["separator_1", pluginSeparator]);
    const merged = mergeEntryOrderPreservingUnknown(
        ["a", "b", "separator_1", "c"],
        savedOrder,
        knownOrder,
        separators,
    );
    assert.deepEqual(merged.filter((key) => knownOrder.includes(key)), knownOrder);
    assert.deepEqual(merged.filter((key) => !knownOrder.includes(key)), ["plugin:name:item", pluginSeparator]);
    assert.deepEqual(resolveEntryOrder(
        ["a", "b", "separator_1", "c", pluginSeparator, "plugin:name:item"],
        merged,
        separators,
    ), merged);
});

test("entry order falls back when separators are adjacent or at an edge", () => {
    const separators = new Set(["s1", "s2"]);
    const defaults = ["a", "s1", "b", "s2", "c"];
    assert.deepEqual(resolveEntryOrder(defaults, ["s1", "a", "b", "s2", "c"], separators), defaults);
    assert.deepEqual(resolveEntryOrder(defaults, ["a", "s1", "s2", "b", "c"], separators), defaults);
});

test("entry order rejects drops that create invalid separator positions", () => {
    const separators = new Set(["s1", "s2"]);
    const constrainedOrder = ["a", "s1", "b", "s2", "c"];
    assert.equal(moveEntryOrder(constrainedOrder, "s1", "a", false, separators), undefined);
    assert.equal(moveEntryOrder(constrainedOrder, "b", "s1", false, separators), undefined);
    assert.deepEqual(moveEntryOrder(["a", "x", "s1", "b", "y", "s2", "c"], "a", "s1", true, separators),
        ["x", "s1", "a", "b", "y", "s2", "c"]);
});

test("entry order preserves plugin registration slots", () => {
    const items = [{key: "a"}, {key: "plugin"}, {key: "b"}, {key: "separator"}];
    assert.deepEqual(reorderEntrySlots(items, ["b", "separator", "a"], (item) => item.key),
        [{key: "b"}, {key: "plugin"}, {key: "separator"}, {key: "a"}]);
});

test("top bar order can move entries across its fixed boundary while preserving an unavailable plugin slot", () => {
    const defaultOrder = ["barSync", "barBack", "drag", "toolbarVIP", "barPlugins"];
    const savedOrder = ["barBack", "plugin:missing:item", "drag", "barSync", "toolbarVIP", "barPlugins"];
    assert.deepEqual(mergeEntryOrderPreservingUnknown(defaultOrder, savedOrder, [
        "barBack",
        "toolbarVIP",
        "drag",
        "barSync",
        "barPlugins",
    ]), [
        "barBack",
        "plugin:missing:item",
        "toolbarVIP",
        "drag",
        "barSync",
        "barPlugins",
    ]);
});

test("new top bar entries use their default side while saved entries keep their user placement", () => {
    const defaultOrder = ["leftBuiltin", "leftNew", "drag", "rightNew", "rightBuiltin"];
    assert.deepEqual(resolveEntryOrderWithBoundaryDefaults(defaultOrder, [
        "drag",
        "leftBuiltin",
        "rightBuiltin",
    ], "drag", new Set()), [
        "leftNew",
        "drag",
        "rightNew",
        "leftBuiltin",
        "rightBuiltin",
    ]);
    assert.deepEqual(resolveEntryOrderWithBoundaryDefaults(defaultOrder, [
        "rightBuiltin",
        "rightNew",
        "drag",
        "leftNew",
        "leftBuiltin",
    ], "drag", new Set()), [
        "rightBuiltin",
        "rightNew",
        "drag",
        "leftNew",
        "leftBuiltin",
    ]);
});

test("tab menu ordering handles mutually exclusive and conditional entries", () => {
    const order = [
        "copy",
        "split",
        "unpin",
        "pin",
        "tabToWindow",
        "separator_1",
        "closeRight",
        "closeLeft",
        "closeUnmodified",
        "closeAll",
        "closeOthers",
        "close",
    ];
    const reorder = (pinKey: "pin" | "unpin") => reorderEntrySlots([
        {key: "close"},
        {key: "separator_1"},
        {key: "split"},
        {key: "copy"},
        {key: pinKey},
        {key: "tabToWindow"},
    ], order, (item) => item.key).map((item) => item.key);

    assert.deepEqual(reorder("pin"), ["copy", "split", "pin", "tabToWindow", "separator_1", "close"]);
    assert.deepEqual(reorder("unpin"), ["copy", "split", "unpin", "tabToWindow", "separator_1", "close"]);
});
