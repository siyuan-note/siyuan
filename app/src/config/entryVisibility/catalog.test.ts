import {IMAGE_OCR_MENU} from "../../menus/declarations/imageOCRMenu";
import {createDeclaredMenu} from "../../menus/declarations/menuDeclaration";
const imageOCRContext = {
    textAvailable: true, localAvailable: true, aiAvailable: true,
    getStatus: async () => false, openResult: () => {}, copyText: () => {}, clearText: () => {}, runLocal: () => {}, runAI: () => {},
};
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import test from "node:test";
import {
    DESKTOP_TOOLBAR_ENTRIES,
    getDefaultToolbar,
    getPluginToolbarEntryKey,
    markPluginToolbarEntries,
    TOOLBAR_ENTRY_ROOT_PATH,
} from "../../protyle/toolbar/defaults";
import {
    entryCatalog,
    getEntryCatalogChildren,
    getEntryCatalogCustomDefaultVisibility,
    getEntryCatalogDefaultVisibility,
    getEntryCatalogNode,
    getEntryCatalogPathChain,
    getEntryCatalogSection,
    getDockEntryKey,
    getDockEntryPosition,
    getEntryParentPath,
    getEntryOrderParents,
    getEntryPaths,
    getLegacyPluginTopBarEntryKey,
    getPluginDockEntryKey,
    getPluginSlashEntryKey,
    getPluginTopBarEntryKey,
    getSlashMenuEntryPath,
    isEntryCatalogNodeConfigurable,
    isEntryOrderSortable,
    refreshDockCatalog,
    refreshSlashMenuCatalog,
    refreshTopBarCatalog,
    refreshToolbarCatalog,
    refreshToolbarCatalogEntries,
    SLASH_MENU_ROOT_PATH,
    TOP_BAR_ROOT_PATH,
} from "./catalog";
import {getBuiltinProfileEntryVisibility} from "./profile";
import {FLASHCARD_SLASH_TYPES} from "../../card/flashcardV2AuthoringTypes";

test("card creation is an optional keyboard action in the no-selection context", () => {
    const context = TOOLBAR_ENTRY_ROOT_PATH + ".mobile-input";
    const key = "mobile-quickMakeCard";
    const path = context + "." + key;
    const siblings = getEntryCatalogChildren(context).map(item => item.key);
    assert.equal(siblings[siblings.indexOf(key) - 1], "mobile-movedown");
    assert.equal(getEntryCatalogNode(path).simple, false);
    assert.equal(getEntryCatalogDefaultVisibility(path), false);
    assert.equal(getEntryCatalogCustomDefaultVisibility(path), false);
    assert.equal(getEntryCatalogNode(TOOLBAR_ENTRY_ROOT_PATH + ".mobile-selection." + key), undefined);
});

test("reference creation visibility has stable paths and preserves existing defaults", () => {
    const path = "editor.ref";
    assert.deepEqual(getEntryCatalogChildren(path).map(item => item.key), ["newFile", "newSubDoc", "newFileAtPath", "preBlockRef"]);
    assert.equal(isEntryOrderSortable(path), false);
    for (const key of ["newFile", "newSubDoc", "newFileAtPath", "preBlockRef"]) {
        const entryPath = `${path}.${key}`;
        const entry = getEntryCatalogNode(entryPath);
        assert.equal(entry.type, "entry");
        assert.equal(getEntryParentPath(entryPath), path);
        assert.equal(entry.simple, true);
        assert.equal(entry.sortable, false);
        assert.equal(getEntryCatalogDefaultVisibility(entryPath), true);
        assert.equal(getEntryCatalogCustomDefaultVisibility(entryPath), true);
        assert.equal(getBuiltinProfileEntryVisibility("simple", entry.simple), true);
        assert.equal(getBuiltinProfileEntryVisibility("full", entry.simple), true);
    }
});

test("the desktop main menu has no standalone Markdown entry or configurable application section", () => {
    assert.equal(getEntryCatalogNode("application.markdownEditor"), undefined);
    assert.equal(getEntryCatalogSection("application"), undefined);
    const source = readFileSync(resolve(process.cwd(), "src/menus/mainMenu.ts"), "utf8");
    assert.doesNotMatch(source, /id: "markdownEditor"/);
    assert.ok(source.indexOf('id: "workspaceList"') < source.indexOf('id: "layout"'));
});

test("image OCR actions retain their configurable paths and order", t => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {configurable: true, value: {siyuan: {languages: {}}}});
    t.after(() => {
        if (descriptor) {
            Object.defineProperty(globalThis, "window", descriptor);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    });
    const imageAction = getEntryCatalogNode("editor.image.ocrText");
    assert.equal(imageAction.type, "entry");
    assert.equal(imageAction.simple, false);
    assert.equal(imageAction.sortable, false);
    assert.equal(getEntryParentPath("editor.image.ocrText"), "editor.image");
    assert.deepEqual(getEntryCatalogChildren("editor.image").map(item => item.key), ["ocrText", "copyAsPNG", "flashcardImageOcclusion"]);
    const copyImage = getEntryCatalogNode("editor.image.copyAsPNG");
    assert.equal(copyImage.type, "entry");
    assert.equal(copyImage.simple, false);
    assert.equal(copyImage.sortable, false);
    assert.equal(getEntryParentPath("editor.image.copyAsPNG"), "editor.image");
    assert.deepEqual(getEntryCatalogChildren("inline.image.ocr").map(item => item.key), [
        "ocrResult", "copyOCRText", "clearOCRText", "separator_reOCR", "reOCR", "reAIOCR",
    ]);
    assert.equal(getEntryCatalogNode("inline.image.ocr.copyOCRText").simple, false);
    assert.equal(getEntryParentPath("inline.image.ocr.copyOCRText"), "inline.image.ocr");
    assert.equal(getEntryCatalogNode("inline.image.ocr.clearOCRText").simple, false);
    assert.equal(getEntryParentPath("inline.image.ocr.clearOCRText"), "inline.image.ocr");
    assert.equal(getEntryCatalogNode("inline.image.ocr.reAIOCR").simple, false);
    assert.equal(getEntryParentPath("inline.image.ocr.reAIOCR"), "inline.image.ocr");
    assert.deepEqual(createDeclaredMenu(IMAGE_OCR_MENU, imageOCRContext).submenu.map(item => item.id),
        getEntryCatalogChildren("inline.image.ocr").map(item => item.key));
});

test("remove list precedes list types in single and multiple block conversion menus", () => {
    for (const path of ["gutter.single.turnInto", "gutter.multi.turnInto"]) {
        const keys = getEntryCatalogChildren(path).map(item => item.key);
        assert.equal(keys[keys.indexOf("list") - 1], "removeList");
        const entry = getEntryCatalogNode(`${path}.removeList`);
        assert.equal(entry.type, "entry");
        assert.equal(entry.simple, true);
        assert.equal(getEntryParentPath(`${path}.removeList`), path);
    }
});

test("document tree duplication follows single-document duplication in the configurable menu", () => {
    const children = getEntryCatalogChildren("docTree.document.copy");
    assert.deepEqual(children.slice(-2).map(item => item.key), ["duplicate", "duplicateTree"]);
    const entry = getEntryCatalogNode("docTree.document.copy.duplicateTree");
    assert.equal(entry.type, "entry");
    assert.equal(entry.simple, true);
    assert.equal(getEntryParentPath("docTree.document.copy.duplicateTree"), "docTree.document.copy");
    assert.equal(getEntryCatalogNode("docTree.multi.copy.duplicateTree"), undefined);
});

test("embedded heading levels follow display modes and expose all levels in Simple", () => {
    const path = "gutter.single.blockEmbed";
    assert.deepEqual(getEntryCatalogChildren(path).map(entry => entry.key), [
        "refresh", "update", "refPopover", "separator_breadcrumb", "embedBlockBreadcrumb", "embedBlockBreadcrumbParentPath",
        "headingEmbedMode", "embedHeadingLevel", "separator_conversion", "convertToBlocks", "convertToReferences",
    ]);
    const levelPath = `${path}.embedHeadingLevel`;
    for (const key of ["convertToBlocks", "convertToReferences"]) {
        assert.equal(getEntryCatalogNode(`${path}.${key}`).simple, true);
        assert.equal(getEntryParentPath(`${path}.${key}`), path);
    }
    assert.equal(getEntryCatalogNode(`${path}.separator_conversion`).type, "separator");
    assert.equal(getEntryCatalogNode(`${path}.embedBlockBreadcrumbParentPath`)?.simple, true);
    assert.equal(getEntryParentPath(`${path}.embedBlockBreadcrumbParentPath`), path);
    for (const key of ["embedBlockBreadcrumb", "embedBlockBreadcrumbParentPath"]) {
        const parent = `${path}.${key}`;
        assert.deepEqual(getEntryCatalogChildren(parent).map(item => item.key), ["enable", "disable", "default"]);
        getEntryCatalogChildren(parent).forEach(item => {
            assert.equal(item.simple, true);
            assert.equal(getEntryParentPath(`${parent}.${item.key}`), parent);
        });
    }
    assert.equal(getEntryCatalogNode(levelPath)?.simple, true);
    assert.deepEqual(getEntryCatalogChildren(levelPath).map(entry => entry.key), [
        "auto", "heading1", "heading2", "heading3", "heading4", "heading5", "heading6",
    ]);
    getEntryCatalogChildren(levelPath).forEach(entry => {
        assert.equal(entry.type, "entry");
        assert.equal(entry.simple, true);
    });
});

test("embed toolbars and popover menus remain visible by default and have independent configuration", () => {
    const toolbar = getEntryCatalogNode("editor.blockEmbed.toolbar");
    assert.equal(toolbar.type, "entry");
    assert.equal(toolbar.simple, true);
    assert.equal(toolbar.sortable, false);
    assert.equal(getEntryParentPath("editor.blockEmbed.toolbar"), "editor.blockEmbed");
    assert.equal(getEntryCatalogDefaultVisibility("editor.blockEmbed.toolbar"), true);
    assert.equal(getEntryCatalogCustomDefaultVisibility("editor.blockEmbed.toolbar"), true);
    const popover = getEntryCatalogNode("gutter.single.blockEmbed.refPopover");
    assert.equal(popover.type, "entry");
    assert.equal(popover.simple, true);
    assert.equal(getEntryParentPath("gutter.single.blockEmbed.refPopover"), "gutter.single.blockEmbed");
});

const slashMenuBuiltinOrder = [
    "template",
    "widget",
    "assets",
    "ref",
    "blockEmbed",
    "aiWriting",
    "database",
    "newFileRef",
    "newSubDocRef",
    "separator_1",
    "heading1",
    "heading2",
    "heading3",
    "heading4",
    "heading5",
    "heading6",
    "list",
    "orderedList",
    "check",
    "quote",
    "horizontalSuperBlock",
    "verticalSuperBlock",
    "tabs",
    "mindmap",
    "calloutNote",
    "calloutTip",
    "calloutImportant",
    "calloutWarning",
    "calloutCaution",
    "code",
    "table",
    "line",
    "math",
    "html",
    "databaseTableView",
    "databaseListView",
    "databaseGalleryView",
    "databaseKanbanView",
    "databaseCalendarView",
    "separator_2",
    "emoji",
    "link",
    "bold",
    "italic",
    "underline",
    "strike",
    "mark",
    "sup",
    "sub",
    "inlineCode",
    "kbd",
    "tag",
    "inlineMath",
    "separator_3",
    "insertIOSPhotos",
    "insertAsset",
    "insertHTMLFile",
    "insertIframeURL",
    "insertImgURL",
    "insertVideoURL",
    "insertAudioURL",
    "separator_4",
    "staff",
    "chart",
    "flowChart",
    "graph",
    "mermaid",
    "UML",
    "separator_5",
    "infoStyle",
    "successStyle",
    "warningStyle",
    "errorStyle",
    "clearFontStyle",
];

test("inline tag and reference menus register the tag conversion actions", t => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    const languages = {ref: "Reference", preBlockRef: "Pre-reference", convertToRegularTag: "Convert to regular tag"};
    Object.defineProperty(globalThis, "window", {configurable: true, value: {siyuan: {languages: {...languages, tagReference: "Tag reference"}}}});
    t.after(() => {
        if (descriptor) {
            Object.defineProperty(globalThis, "window", descriptor);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    });
    const conversion = "inline.ref.turnInto";
    const entry = getEntryCatalogNode(`${conversion}.tagReference`);
    assert.equal(getEntryCatalogChildren(conversion).at(-1), entry);
    assert.equal(getEntryParentPath(`${conversion}.tagReference`), conversion);
    assert.equal(entry.type, "entry");
    assert.equal(entry.simple, true);
    assert.equal(entry.label(), "Tag reference");
    const path = "inline.tag";
    assert.deepEqual(getEntryCatalogChildren(path).map(item => item.key), [
        "tag", "separator_1", "search", "backlinks", "ref", "preBlockRef", "rename", "separator_2",
        "convertToRegularTag", "turnIntoText", "copy", "cut", "remove",
    ]);
    for (const [key, label] of Object.entries(languages)) {
        const entryPath = `${path}.${key}`;
        const entry = getEntryCatalogNode(entryPath);
        assert.equal(getEntryParentPath(entryPath), path);
        assert.equal(entry.type, "entry");
        assert.equal(entry.simple, true);
        assert.equal(entry.label(), label);
    }
});

test("definition conversion retains parent paths and registers original block choices", () => {
    for (const id of ["defBlock", "defBlockChildren"]) {
        const path = `inline.ref.turnInto.${id}`;
        assert.equal(getEntryCatalogNode(path).simple, false);
        assert.deepEqual(getEntryCatalogChildren(path).map((item) => item.key), ["originalToRef", "originalToEmbed"]);
        for (const child of getEntryCatalogChildren(path)) {
            assert.equal(child.type, "entry");
            assert.equal(child.simple, true);
            assert.equal(getEntryParentPath(`${path}.${child.key}`), path);
        }
    }
});

test("entry catalog paths are unique and indexed", () => {
    const paths: string[] = [];
    const visit = (prefix: string, nodes: typeof entryCatalog[number]["children"]) => {
        nodes.forEach((item) => {
            const path = `${prefix}.${item.key}`;
            paths.push(path);
            assert.equal(getEntryCatalogNode(path), item);
            assert.equal(getEntryParentPath(path), prefix);
            if (item.children) {
                visit(path, item.children);
            }
        });
    };
    entryCatalog.forEach((section) => visit(section.key, section.children));
    assert.equal(new Set(paths).size, paths.length);
    assert.deepEqual(new Set(getEntryPaths()), new Set(paths.filter((path) =>
        isEntryCatalogNodeConfigurable(getEntryCatalogNode(path)!))));
});

test("top bar catalog includes a fixed drag boundary in built-in DOM order", () => {
    assert.equal(TOP_BAR_ROOT_PATH, "topBar");
    assert.deepEqual(getEntryCatalogChildren(TOP_BAR_ROOT_PATH).map((item) => item.key), [
        "barSync",
        "barDailyNote",
        "barRiffCard",
        "barBack",
        "barForward",
        "drag",
        "toolbarVIP",
        "toolbarTitle",
        "barPlugins",
        "barCommand",
        "barSearch",
        "barZoom",
        "barMode",
        "barExit",
    ]);
    const drag = getEntryCatalogNode("topBar.drag")!;
    assert.equal(drag.fixed, true);
    assert.equal(isEntryCatalogNodeConfigurable(drag), false);
    assert.equal(getEntryPaths().includes("topBar.drag"), false);
    assert.equal(getEntryOrderParents().includes(TOP_BAR_ROOT_PATH), true);
    assert.equal(getEntryCatalogNode("topBar.barMainMenu"), undefined);
    assert.equal(getEntryCatalogNode("topBar.barMore"), undefined);
    assert.equal(getEntryCatalogNode("topBar.windowControls"), undefined);
});

test("top bar markup stays aligned with its configurable built-in catalog", () => {
    const source = readFileSync(resolve(process.cwd(), "src/layout/topBar.ts"), "utf8");
    const markupKeys = Array.from(source.matchAll(/data-topbar-entry="([^"]+)"/g), (match) => match[1]);
    const catalogKeys = getEntryCatalogChildren(TOP_BAR_ROOT_PATH)
        .filter(isEntryCatalogNodeConfigurable)
        .map((item) => item.key);
    assert.deepEqual(markupKeys, catalogKeys);
    assert.match(source, /id="drag"/);
    assert.doesNotMatch(source, /id="drag"[^>]*data-topbar-entry/);
});

test("desktop daily note and flashcard top bar entries are visible in both built-in profiles", () => {
    for (const key of ["barDailyNote", "barRiffCard"]) {
        const path = `${TOP_BAR_ROOT_PATH}.${key}`;
        const entry = getEntryCatalogNode(path)!;
        const defaultVisible = getEntryCatalogDefaultVisibility(path);
        assert.equal(defaultVisible, true);
        assert.equal(entry.simpleDefaultVisible, true);
        assert.equal(getEntryCatalogCustomDefaultVisibility(path), false);
        assert.equal(getBuiltinProfileEntryVisibility("full", entry.simple, defaultVisible,
            entry.simpleDefaultVisible), true);
        assert.equal(getBuiltinProfileEntryVisibility("simple", entry.simple, defaultVisible,
            entry.simpleDefaultVisible), true);
    }
});

const topBarElement = (attributes: Record<string, string>) => ({
    getAttribute: (name: string) => attributes[name] ?? null,
}) as unknown as Element;

test("top bar catalog inserts plugin entries on their declared side of the fixed boundary", () => {
    const leftKey = getPluginTopBarEntryKey("plugin.one", "left.item");
    const rightKey = getPluginTopBarEntryKey("plugin.two", "right.item");
    const legacyKey = getLegacyPluginTopBarEntryKey("plugin.two", 1);
    try {
        refreshTopBarCatalog([{
            name: "plugin.one",
            displayName: "Plugin One",
            topBarIcons: [topBarElement({
                id: "plugin_one:left.item",
                "data-id": "left.item",
                "data-topbar-entry": leftKey,
                "data-location": "left",
                "aria-label": "Left Item",
            })],
        }, {
            name: "plugin.two",
            topBarIcons: [topBarElement({
                id: "plugin_two:right.item",
                "data-id": "right.item",
                "data-topbar-entry": rightKey,
                "data-location": "right",
                "aria-label": "Right Item",
            }), topBarElement({
                id: "plugin_two_1",
                "data-topbar-entry": legacyKey,
                "data-location": "right",
                "aria-label": "Legacy Item",
            })],
        }]);
        const children = getEntryCatalogChildren(TOP_BAR_ROOT_PATH);
        const keys = children.map((item) => item.key);
        assert.deepEqual(keys.slice(0, 7), ["barSync", "barDailyNote", "barRiffCard", "barBack", "barForward", leftKey, "drag"]);
        assert.deepEqual(keys.slice(keys.indexOf("toolbarTitle"), keys.indexOf("barCommand")), [
            "toolbarTitle",
            rightKey,
            legacyKey,
            "barPlugins",
        ]);
        assert.equal(getEntryCatalogNode(`${TOP_BAR_ROOT_PATH}.${leftKey}`)?.label(),
            "Plugin One - Left Item");
        assert.equal(getEntryCatalogNode(`${TOP_BAR_ROOT_PATH}.${rightKey}`)?.label(),
            "plugin.two - Right Item");
        assert.equal(getEntryParentPath(`${TOP_BAR_ROOT_PATH}.${legacyKey}`), TOP_BAR_ROOT_PATH);
    } finally {
        refreshTopBarCatalog([]);
    }
    assert.equal(getEntryCatalogNode(`${TOP_BAR_ROOT_PATH}.${leftKey}`), undefined);
    assert.equal(getEntryCatalogNode(`${TOP_BAR_ROOT_PATH}.${rightKey}`), undefined);
});

test("top bar catalog keeps the assigned key when a legacy item changes array index", () => {
    const key = getLegacyPluginTopBarEntryKey("plugin.name", 2);
    try {
        refreshTopBarCatalog([{
            name: "plugin.name",
            topBarIcons: [topBarElement({
                id: "plugin_name_2",
                "data-topbar-entry": key,
                "data-location": "right",
                "aria-label": "Legacy Item",
            })],
        }]);
        assert.equal(getEntryCatalogNode(`${TOP_BAR_ROOT_PATH}.${key}`)?.key, key);
        assert.equal(getEntryCatalogNode(`${TOP_BAR_ROOT_PATH}.${getLegacyPluginTopBarEntryKey("plugin.name", 0)}`),
            undefined);
    } finally {
        refreshTopBarCatalog([]);
    }
});

test("plugin top bar entries use the legacy unpinned list as their default visibility", () => {
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    const key = getPluginTopBarEntryKey("plugin.name", "item");
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
            siyuan: {
                storage: {
                    "local-plugintopunpin": ["plugin_name:item"],
                },
            },
        },
    });
    try {
        refreshTopBarCatalog([{
            name: "plugin.name",
            topBarIcons: [topBarElement({
                id: "plugin_name:item",
                "data-id": "item",
                "data-location": "right",
                "aria-label": "Item",
            })],
        }]);
        assert.equal(getEntryCatalogDefaultVisibility(`${TOP_BAR_ROOT_PATH}.${key}`), false);
        window.siyuan.storage["local-plugintopunpin"] = [];
        assert.equal(getEntryCatalogDefaultVisibility(`${TOP_BAR_ROOT_PATH}.${key}`), true);
    } finally {
        refreshTopBarCatalog([]);
        if (windowDescriptor) {
            Object.defineProperty(globalThis, "window", windowDescriptor);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});

test("toolbar catalog follows the default toolbar declaration", () => {
    const blockType = getEntryCatalogNode("editor.toolbar.block-type");
    assert.equal(blockType.simple, true);
    assert.equal(blockType.key, "block-type");
    const children = getEntryCatalogChildren(TOOLBAR_ENTRY_ROOT_PATH).filter(item => !item.key.startsWith("mobile-"));
    assert.deepEqual(children.map((item) => item.key), DESKTOP_TOOLBAR_ENTRIES.map((item) => item.key));
    assert.equal(children.filter((item) => item.type === "separator").length, 2);
    const familyIndex = children.findIndex(item => item.key === "font-family");
    assert.deepEqual(children.slice(familyIndex, familyIndex + 3).map(item => item.key),
        ["font-family", "font-size", "text"]);
    assert.deepEqual(children.filter((item) => !item.simple).map(item => item.key),
        ["font-family", "font-size", "sup", "sub", "kbd", "inline-math"]);
});

test("inline text quote and paste entries follow the menu order", t => {
    const keys = getEntryCatalogChildren("inline.text").map((item) => item.key);
    const quote = getEntryCatalogNode("inline.text.agentQuote");
    assert.equal(quote.type, "entry");
    assert.equal(quote.simple, true);
    assert.equal(getEntryCatalogDefaultVisibility("inline.text.agentQuote"), true);
    assert.equal(getEntryParentPath("inline.text.agentQuote"), "inline.text");
    const index = keys.indexOf("agentQuote");
    assert.deepEqual(keys.slice(index - 1, index + 2), ["copyPlainText", "agentQuote", "cut"]);
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {configurable: true, value: {siyuan: {languages: {agentQuote: "Quote"}}}});
    t.after(() => {
        if (descriptor) {
            Object.defineProperty(globalThis, "window", descriptor);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    });
    assert.equal(quote.label(), "Quote");
    const pasteIndex = keys.indexOf("paste");
    assert.deepEqual(keys.slice(pasteIndex, pasteIndex + 3), [
        "paste",
        "pasteAndKeepSourceFormat",
        "pasteAsPlainText",
    ]);
});

test("toolbar catalog follows plugin insertion slots and removes unloaded plugin entries", () => {
    const defaults = getDefaultToolbar(false).map((item) => typeof item === "string" ? {name: item} : item);
    const pluginItem = {name: "shared.item"};
    const pluginKey = getPluginToolbarEntryKey("plugin.name", pluginItem.name);
    const pluginSeparatorKey = getPluginToolbarEntryKey("plugin.name", "1", "separator");
    try {
        const toolbar = markPluginToolbarEntries(defaults,
            [defaults[0], pluginItem, "|", ...defaults.slice(1)], "plugin.name", () => "Plugin Name - Shared Item")
            .map((item) => typeof item === "string" ? {name: item} : item);
        refreshToolbarCatalog(toolbar);
        const children = getEntryCatalogChildren(TOOLBAR_ENTRY_ROOT_PATH).filter(item => !item.key.startsWith("mobile-"));
        assert.deepEqual(children.slice(0, 4).map((item) => item.key), [
            DESKTOP_TOOLBAR_ENTRIES[0].key,
            pluginKey,
            pluginSeparatorKey,
            DESKTOP_TOOLBAR_ENTRIES[1].key,
        ]);
        assert.equal(getEntryCatalogNode(`${TOOLBAR_ENTRY_ROOT_PATH}.${pluginKey}`)?.label(),
            "Plugin Name - Shared Item");
        assert.equal(getEntryCatalogNode(`${TOOLBAR_ENTRY_ROOT_PATH}.${pluginSeparatorKey}`)?.type, "separator");
        assert.equal(getEntryParentPath(`${TOOLBAR_ENTRY_ROOT_PATH}.${pluginKey}`), TOOLBAR_ENTRY_ROOT_PATH);
    } finally {
        refreshToolbarCatalog(defaults);
    }
    assert.equal(getEntryCatalogNode(`${TOOLBAR_ENTRY_ROOT_PATH}.${pluginKey}`), undefined);
});

test("toolbar catalog accepts plugin entries from the owner window snapshot", () => {
    const pluginKey = getPluginToolbarEntryKey("owner", "action");
    const defaults = getDefaultToolbar(false).map((item) => typeof item === "string" ? {name: item} : item);
    try {
        refreshToolbarCatalogEntries([
            {key: "block-type", label: "Block type", separator: false},
            {key: pluginKey, label: "Owner - Action", separator: false},
            {key: "block-ref", label: "Block reference", separator: false},
        ]);
        const children = getEntryCatalogChildren(TOOLBAR_ENTRY_ROOT_PATH)
            .filter(item => !item.key.startsWith("mobile-"));
        assert.deepEqual(children.slice(0, 3).map(item => item.key), ["block-type", pluginKey, "block-ref"]);
        assert.equal(getEntryCatalogNode(`${TOOLBAR_ENTRY_ROOT_PATH}.${pluginKey}`)?.label(), "Owner - Action");
    } finally {
        refreshToolbarCatalog(defaults);
    }
});

test("dock catalog refreshes unique plugin docks and removes unloaded entries", () => {
    const firstKey = getPluginDockEntryKey("plugin.one", "shared.id");
    const secondKey = getPluginDockEntryKey("plugin.two", "shared.id");
    try {
        refreshDockCatalog([{
            name: "plugin.one",
            displayName: "Plugin One",
            docks: {
                first: {
                    id: "shared.id",
                    config: {title: "First Dock", position: "LeftTop", index: 0},
                },
                duplicate: {
                    id: "shared.id",
                    config: {title: "Duplicate Dock", position: "RightBottom", index: 1},
                },
            },
        }, {
            name: "plugin.two",
            displayName: "Plugin Two",
            docks: {
                second: {
                    id: "shared.id",
                    config: {title: "Second Dock", position: "BottomRight", index: 2},
                },
            },
        }]);

        const children = getEntryCatalogChildren("dock");
        assert.deepEqual(children.slice(-2).map((item) => item.key), [firstKey, secondKey]);
        assert.equal(children.filter((item) => item.key === firstKey).length, 1);
        assert.equal(getEntryCatalogNode(`dock.${firstKey}`)?.label(), "Plugin One - First Dock");
        assert.equal(getEntryCatalogNode(`dock.${secondKey}`)?.label(), "Plugin Two - Second Dock");
        assert.equal(getEntryParentPath(`dock.${firstKey}`), "dock");
        assert.equal(getDockEntryPosition(firstKey), "LeftTop");
        assert.equal(getDockEntryPosition(secondKey), "BottomRight");
    } finally {
        refreshDockCatalog([]);
    }
    assert.equal(getEntryCatalogNode(`dock.${firstKey}`), undefined);
    assert.equal(getDockEntryPosition(firstKey), undefined);
});

test("the pre-reference dock is visible by default below backlinks", () => {
    const keys = getEntryCatalogChildren("dock").map(item => item.key);
    assert.equal(keys.indexOf("preRef"), keys.indexOf("backlink") + 1);
    assert.equal(getEntryParentPath("dock.preRef"), "dock");
    assert.equal(getEntryCatalogNode("dock.preRef").simple, true);
    assert.equal(getEntryCatalogDefaultVisibility("dock.preRef"), true);
    assert.equal(getEntryCatalogCustomDefaultVisibility("dock.preRef"), true);
});

test("dock catalog exposes the built-in default positions", () => {
    const positions = {
        file: "LeftTop",
        outline: "LeftTop",
        bookmark: "LeftBottom",
        tag: "LeftBottom",
        backlink: "RightBottom",
        preRef: "RightBottom",
        agentChat: "RightTop",
        inbox: "LeftTop",
        graph: "RightTop",
        globalGraph: "RightTop",
    };
    Object.entries(positions).forEach(([key, position]) => {
        assert.equal(getDockEntryPosition(key), position, key);
    });
});

test("dock catalog refreshes plugin placement metadata and resolves runtime types", () => {
    const runtimeType = "plugin.runtime-dock";
    const stableKey = getPluginDockEntryKey("plugin.runtime", "stable.id");
    const plugins = (position: TPluginDockPosition, index: number) => [{
        name: "plugin.runtime",
        docks: {
            [runtimeType]: {
                id: "stable.id",
                config: {title: "Runtime Dock", position, index},
            },
        },
    }];
    const element = (attributes: Record<string, string>) => ({
        getAttribute: (name: string) => attributes[name] ?? null,
    }) as unknown as Element;
    try {
        refreshDockCatalog(plugins("LeftTop", 0));
        const initialChildren = getEntryCatalogChildren("dock");
        assert.equal(getDockEntryKey(element({"data-type": runtimeType})), stableKey);
        assert.equal(getDockEntryKey(element({
            "data-entry-id": "explicit-entry",
            "data-type": runtimeType,
        })), "explicit-entry");
        assert.equal(getDockEntryPosition(stableKey), "LeftTop");

        refreshDockCatalog(plugins("LeftTop", 1));
        const indexChangedChildren = getEntryCatalogChildren("dock");
        assert.notEqual(indexChangedChildren, initialChildren);
        refreshDockCatalog(plugins("LeftTop", 1));
        assert.equal(getEntryCatalogChildren("dock"), indexChangedChildren);

        refreshDockCatalog(plugins("RightBottom", 1));
        assert.equal(getDockEntryPosition(stableKey), "RightBottom");
    } finally {
        refreshDockCatalog([]);
    }
    assert.equal(getDockEntryKey(element({"data-type": runtimeType})), runtimeType);
    assert.equal(getDockEntryPosition(stableKey), undefined);
    assert.equal(getDockEntryPosition("file"), "LeftTop");
});

test("plugin dock keys encode dotted names and IDs without ambiguity", () => {
    const dottedPlugin = getPluginDockEntryKey("plugin.name", "entry");
    const dottedEntry = getPluginDockEntryKey("plugin", "name.entry");
    assert.equal(dottedPlugin, "plugin:plugin%2Ename:entry");
    assert.equal(dottedEntry, "plugin:plugin:name%2Eentry");
    assert.notEqual(dottedPlugin, dottedEntry);
    assert.equal(dottedPlugin.includes("."), false);
    assert.equal(dottedEntry.includes("."), false);
});

test("slash menu catalog follows the built-in hint order", () => {
    const section = getEntryCatalogSection("editor.slash");
    assert.deepEqual(section?.children.map((item) => item.key), ["menu"]);
    const children = getEntryCatalogChildren(SLASH_MENU_ROOT_PATH);
    const cardEntries = FLASHCARD_SLASH_TYPES.map(item => item.id);
    assert.equal(cardEntries.at(-1), "flashcardImageOcclusion");
    const afterReference = slashMenuBuiltinOrder.indexOf("newSubDocRef") + 1;
    assert.deepEqual(children.map((item) => item.key), ["frequent", ...slashMenuBuiltinOrder.slice(0, afterReference),
        ...cardEntries, ...slashMenuBuiltinOrder.slice(afterReference)]);
    assert.equal(children.filter((item) => item.type === "entry").length, 70 + cardEntries.length);
    assert.equal(children.filter((item) => item.type === "separator").length, 5);
    assert.equal(children.filter(item => item.key !== "frequent" && !cardEntries.some(key => key === item.key))
        .every((item) => item.simple), true);
    assert.equal(children.filter(item => cardEntries.some(key => key === item.key)).every(item => !item.simple), true);
});

test("slash menu catalog stays aligned with the built-in hint declarations", () => {
    const source = readFileSync(resolve(process.cwd(), "src/protyle/hint/extend.ts"), "utf8");
    const start = source.indexOf("export const getBuiltinSlashMenuItems");
    const end = source.indexOf("export const hintSlash", start);
    assert.notEqual(start, -1);
    assert.notEqual(end, -1);
    const hintOrder = Array.from(source.slice(start, end).matchAll(/\bid: "([^"]+)"/g), (match) => match[1]);
    assert.deepEqual(hintOrder, [...slashMenuBuiltinOrder, "separator_6"]);
});

test("slash menu entries are indexed below their total switch", () => {
    const templatePath = getSlashMenuEntryPath("template");
    assert.equal(SLASH_MENU_ROOT_PATH, "editor.slash.menu");
    assert.equal(templatePath, "editor.slash.menu.template");
    assert.equal(getEntryCatalogNode(SLASH_MENU_ROOT_PATH)?.displayChildrenDirectly, true);
    assert.equal(getEntryCatalogNode(templatePath)?.key, "template");
    assert.equal(getEntryParentPath(templatePath), SLASH_MENU_ROOT_PATH);
    assert.deepEqual(getEntryCatalogPathChain("editor.slash", templatePath), [
        SLASH_MENU_ROOT_PATH,
        templatePath,
    ]);
});

test("plugin slash keys encode dotted names and IDs without ambiguity", () => {
    const dottedPlugin = getPluginSlashEntryKey("plugin.name", "entry");
    const dottedEntry = getPluginSlashEntryKey("plugin", "name.entry");
    const pluginSeparator = getPluginSlashEntryKey("plugin.name", "entry", "separator");
    assert.equal(dottedPlugin, "plugin:plugin%2Ename:entry");
    assert.equal(dottedEntry, "plugin:plugin:name%2Eentry");
    assert.equal(pluginSeparator, "plugin-separator:plugin%2Ename:entry");
    assert.notEqual(dottedPlugin, dottedEntry);
    assert.notEqual(dottedPlugin, pluginSeparator);
    assert.equal(dottedPlugin.includes("."), false);
    assert.equal(dottedEntry.includes("."), false);
});

test("slash menu catalog refreshes unique plugin entries and its plugin separator", () => {
    const firstKey = getPluginSlashEntryKey("plugin.one", "shared.id");
    const secondKey = getPluginSlashEntryKey("plugin.two", "shared.id");
    const fallbackKey = getPluginSlashEntryKey("plugin.three", "fallback");
    try {
        refreshSlashMenuCatalog([{
            name: "plugin.one",
            displayName: "Plugin One",
            protyleSlash: [{
                id: "shared.id",
                html: '<span class="b3-list-item__text">HTML label</span>',
                filter: ["Filter label"],
            }, {
                id: "shared.id",
                html: '<span class="b3-list-item__text">Duplicate</span>',
            }],
        }, {
            name: "plugin.two",
            displayName: "Plugin Two",
            protyleSlash: [{
                id: "shared.id",
                html: "<span>Missing text class</span>",
                filter: ["Filter label"],
            }],
        }, {
            name: "plugin.three",
            displayName: "Plugin Three",
            protyleSlash: [{
                id: "fallback",
                html: "<span>Missing text class</span>",
            }],
        }]);

        const children = getEntryCatalogChildren(SLASH_MENU_ROOT_PATH);
        assert.deepEqual(children.slice(-4).map((item) => item.key), [
            "separator_6",
            firstKey,
            secondKey,
            fallbackKey,
        ]);
        assert.notEqual(firstKey, secondKey);
        assert.equal(children.filter((item) => item.key === firstKey).length, 1);
        assert.equal(getEntryCatalogNode(getSlashMenuEntryPath(firstKey))?.label(), "Plugin One - HTML label");
        assert.equal(getEntryCatalogNode(getSlashMenuEntryPath(secondKey))?.label(), "Plugin Two - Filter label");
        assert.equal(getEntryCatalogNode(getSlashMenuEntryPath(fallbackKey))?.label(), "Plugin Three - fallback");
        assert.equal(getEntryParentPath(getSlashMenuEntryPath(firstKey)), SLASH_MENU_ROOT_PATH);
    } finally {
        refreshSlashMenuCatalog([]);
    }
    assert.equal(getEntryCatalogChildren(SLASH_MENU_ROOT_PATH).some((item) => item.key === "separator_6"), false);
    assert.equal(getEntryCatalogNode(getSlashMenuEntryPath(firstKey)), undefined);
});

test("slash menu catalog keeps only renderable plugin separators", () => {
    const leadingKey = getPluginSlashEntryKey("plugin.separators", "leading", "separator");
    const firstKey = getPluginSlashEntryKey("plugin.separators", "first");
    const middleKey = getPluginSlashEntryKey("plugin.separators", "middle", "separator");
    const consecutiveKey = getPluginSlashEntryKey("plugin.separators", "consecutive", "separator");
    const secondKey = getPluginSlashEntryKey("plugin.separators", "second");
    const trailingKey = getPluginSlashEntryKey("plugin.separators", "trailing", "separator");
    try {
        refreshSlashMenuCatalog([{
            name: "plugin.separators",
            protyleSlash: [{
                id: "leading",
                html: "separator",
            }, {
                id: "first",
                html: "First",
            }, {
                id: "middle",
                html: "separator",
            }, {
                id: "consecutive",
                html: "separator",
            }, {
                id: "second",
                html: "Second",
            }, {
                id: "trailing",
                html: "separator",
            }],
        }]);
        const children = getEntryCatalogChildren(SLASH_MENU_ROOT_PATH);
        assert.deepEqual(children.slice(-4).map((item) => item.key), [
            "separator_6",
            firstKey,
            middleKey,
            secondKey,
        ]);
        assert.equal(getEntryCatalogNode(getSlashMenuEntryPath(middleKey))?.type, "separator");
        [leadingKey, consecutiveKey, trailingKey].forEach((key) => {
            assert.equal(getEntryCatalogNode(getSlashMenuEntryPath(key)), undefined);
        });
    } finally {
        refreshSlashMenuCatalog([]);
    }
});

test("entry order sortability follows its section and parent entry", () => {
    assert.equal(isEntryOrderSortable("editor.slash"), false);
    assert.equal(isEntryOrderSortable(SLASH_MENU_ROOT_PATH), true);
    assert.equal(isEntryOrderSortable("dock"), false);
    assert.equal(isEntryOrderSortable("document.more"), true);
    assert.equal(isEntryOrderSortable("gutter.single.turnInto"), true);
    assert.equal(isEntryOrderSortable("missing"), false);
    assert.equal(getEntryOrderParents().includes("editor.slash"), false);
    assert.equal(getEntryOrderParents().includes(SLASH_MENU_ROOT_PATH), true);
    assert.equal(getEntryOrderParents().includes(TOOLBAR_ENTRY_ROOT_PATH), true);
});

test("callout presets stay aligned across block menu scopes", () => {
    const presetKeys = [
        "calloutNote",
        "calloutTip",
        "calloutImportant",
        "calloutWarning",
        "calloutCaution",
        "calloutCustom",
    ];
    ["gutter.single.turnInto", "gutter.multi.turnInto"].forEach((path) => {
        const keys = getEntryCatalogChildren(path).map(item => item.key);
        const calloutIndex = keys.indexOf("callout");
        assert.notEqual(calloutIndex, -1);
        assert.deepEqual(keys.slice(calloutIndex + 1, calloutIndex + 1 + presetKeys.length), presetKeys);
    });
});

test("paragraph and headings precede list conversions across block menu scopes", () => {
    const headingKeys = ["heading1", "heading2", "heading3", "heading4", "heading5", "heading6"];
    ["gutter.single.turnInto", "gutter.multi.turnInto"].forEach((path) => {
        const keys = getEntryCatalogChildren(path).map(item => item.key);
        assert.equal(keys[0], "paragraph");
        assert.equal(getEntryCatalogNode(`${path}.paragraph`)?.simple, true);
        const headingIndex = keys.indexOf("heading1");
        assert.equal(headingIndex, 1);
        assert.deepEqual(keys.slice(headingIndex, headingIndex + headingKeys.length), headingKeys);
        assert.deepEqual(keys.filter(key => ["list", "orderedList", "check", "quote", "callout"].includes(key)),
            ["list", "orderedList", "check", "quote", "callout"]);
        assert.equal(keys[headingIndex + headingKeys.length], "removeList");
        headingKeys.forEach(key => {
            const entry = getEntryCatalogNode(`${path}.${key}`);
            assert.equal(entry?.type, "entry");
            assert.equal(entry?.simple, true);
        });
    });
});

test("tab conversion belongs to the single block conversion menu", () => {
    const keys = getEntryCatalogChildren("gutter.single.turnInto").map(item => item.key);
    assert.equal(keys[keys.indexOf("tabs") - 1], "calloutCustom");
    assert.equal(keys[keys.indexOf("tabs") + 1], "superBlock");
    assert.equal(getEntryCatalogNode("gutter.single.turnInto.tabs")?.simple, true);
    assert.equal(getEntryCatalogNode("gutter.single.turnInto.tabs")?.type, "entry");
    assert.equal(getEntryCatalogNode("gutter.multi.turnInto.tabs"), undefined);
    assert.equal(keys[keys.indexOf("superBlock") - 1], "tabs");
    assert.equal(keys[keys.indexOf("superBlock") + 1], "code");
    assert.equal(getEntryCatalogNode("gutter.single.turnInto.superBlock")?.simple, true);
    assert.equal(getEntryCatalogNode("gutter.single.turnInto.superBlock")?.type, "entry");
    assert.equal(getEntryCatalogNode("gutter.multi.turnInto.superBlock"), undefined);
});

test("conditional block resource menus have distinct configuration labels", () => {
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
            siyuan: {
                languages: {
                    assets: "Assets",
                    audio: "Audio",
                    video: "Video",
                    listBlock: "List block",
                    listItem: "List item block",
                },
            },
        },
    });
    try {
        assert.equal(getEntryCatalogNode("gutter.single.assetVideo")?.label(), "Video - Assets");
        assert.equal(getEntryCatalogNode("gutter.single.assetAudio")?.label(), "Audio - Assets");
        assert.equal(getEntryCatalogNode("gutter.single.assetIFrame")?.label(), "IFrame - Assets");
        assert.equal(getEntryCatalogNode("gutter.single.listBlock")?.label(), "List block / List item block");
    } finally {
        if (windowDescriptor) {
            Object.defineProperty(globalThis, "window", windowDescriptor);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});

test("sortable entry catalog groups contain valid separator positions", () => {
    getEntryOrderParents().forEach((parentPath) => {
        const children = getEntryCatalogChildren(parentPath);
        assert.ok(children.length > 0, parentPath);
        assert.notEqual(children[0].type, "separator", parentPath);
        assert.notEqual(children[children.length - 1].type, "separator", parentPath);
        children.forEach((item, index) => {
            if (item.type === "separator") {
                assert.notEqual(children[index - 1]?.type, "separator", parentPath);
            }
        });
        assert.equal(new Set(children.map((item) => item.key)).size, children.length, parentPath);
    });
});

test("list block submenu follows the base block entries", () => {
    const children = getEntryCatalogChildren("gutter.single");
    const deleteIndex = children.findIndex((item) => item.key === "delete");
    const separator = children[deleteIndex + 1];
    const listBlock = children[deleteIndex + 2];

    assert.ok(0 <= deleteIndex);
    assert.equal(separator?.key, "separator_listBlock");
    assert.equal(separator?.type, "separator");
    assert.equal(listBlock?.key, "listBlock");
    assert.equal(listBlock?.type, "entry");
    assert.equal(listBlock?.simple, true);
    assert.deepEqual(listBlock?.children?.map((item) => item.key), [
        "taskStatusTodo", "taskStatusInProgress", "taskStatusDone", "taskStatusCanceled", "customTaskStatus",
        "separator_taskStatus",
        "orderedListStart",
        "continueListNumbering",
        "separator_numbering",
        "prependListItem",
        "appendListItem",
    ]);
    assert.equal(getEntryCatalogNode("gutter.single.listBlock.listMindmap"), undefined);
    assert.equal(getEntryCatalogNode("gutter.single.turnInto.listMindmap")?.simple, true);
    assert.equal(getEntryCatalogNode("gutter.single.turnInto.listMindmap")?.type, "entry");
    assert.equal(getEntryParentPath("gutter.single.turnInto.listMindmap"), "gutter.single.turnInto");
    assert.equal(getEntryCatalogNode("gutter.multi.listBlock.listMindmap"), undefined);
    assert.equal(getEntryCatalogNode("gutter.single.listBlock.customTaskStatus")?.simple, true);
    assert.equal(getEntryCatalogNode("gutter.single.listBlock.customTaskStatus")?.type, "entry");
    assert.equal(getEntryCatalogNode("gutter.single.listBlock.taskStatus"), undefined);
    assert.equal(getEntryCatalogNode("gutter.single.listBlock.separator_taskStatus")?.type, "separator");
    const source = readFileSync(resolve(process.cwd(), "src/protyle/gutter/index.ts"), "utf8");
    const submenu = source.slice(source.indexOf("const genListBlockSubmenu"), source.indexOf("return submenu;", source.indexOf("const genListBlockSubmenu")));
    assert.doesNotMatch(submenu, /id: "listMindmap"/);
    const taskSource = readFileSync(resolve(process.cwd(), "src/protyle/wysiwyg/taskStatusDialog.ts"), "utf8");
    assert.deepEqual([...Array.from(taskSource.matchAll(/id: "([^"]+)"/g), match => match[1]),
        ...Array.from(submenu.matchAll(/id: "([^"]+)"/g), match => match[1])],
        listBlock.children.map(item => item.key));
});

test("tabs layout and task actions have their own configurable block menu", () => {
    assert.deepEqual(getEntryCatalogChildren("gutter.single.tabs").map(item => item.key), [
        "tabsPositionTop", "tabsPositionLeft", "tabsPositionWrap", "separator_tabsTask", "tabsTask",
    ]);
    const keys = getEntryCatalogChildren("gutter.single").map(item => item.key);
    const index = keys.indexOf("tabs");
    assert.deepEqual(keys.slice(index - 1, index + 3), [
        "separator_tabs", "tabs", "separator_cancelSuperBlock", "superBlock",
    ]);
    assert.equal(getEntryCatalogNode("gutter.single.tabs")?.simple, true);
    assert.equal(getEntryCatalogNode("gutter.single.tabs.tabsTask")?.simple, true);
    assert.equal(getEntryCatalogNode("gutter.single.tabs.tabsTask")?.type, "entry");
    assert.equal(getEntryCatalogNode("gutter.single.tabs.separator_tabsTask")?.type, "separator");
    const source = readFileSync(resolve(process.cwd(), "src/protyle/gutter/index.ts"), "utf8");
    const submenu = source.slice(source.indexOf('id: "tabsPositionTop"'), source.indexOf('} else if (type === "NodeSuperBlock" && !protyle.disabled)'));
    assert.deepEqual(Array.from(submenu.matchAll(/id: "([^"]+)"/g), match => match[1]),
        getEntryCatalogChildren("gutter.single.tabs").map(item => item.key));
    assert.equal(Array.from(submenu.matchAll(/checked:/g)).length, 4);
    assert.doesNotMatch(submenu, /iconSelect/);
    assert.equal(getEntryCatalogNode("gutter.single.separator_tabs")?.type, "separator");
});

test("super block actions and vertical alignment use their respective menu groups", () => {
    assert.deepEqual(getEntryCatalogChildren("gutter.single.superBlock").map((item) => item.key), [
        "cancelSuperBlock",
        "turnIntoVLayout",
        "turnIntoHLayout",
        "prependSuperBlockColumn",
        "prependSuperBlockChild",
        "appendSuperBlockColumn",
        "appendSuperBlockChild",
    ]);

    const singleLayoutKeys = getEntryCatalogChildren("gutter.single.layout").map((item) => item.key);
    const horizontalSeparatorIndex = singleLayoutKeys.indexOf("separator_1");
    assert.deepEqual(singleLayoutKeys.slice(horizontalSeparatorIndex + 1, horizontalSeparatorIndex + 6), [
        "alignTop",
        "alignMiddle",
        "alignBottom",
        "useDefaultVerticalAlign",
        "separator_verticalAlign",
    ]);
    assert.equal(getEntryCatalogChildren("gutter.multi.layout").some((item) => item.key === "alignTop"), false);
});

test("gutter height menus follow width and stay aligned across selection scopes", () => {
    assert.equal(getEntryCatalogNode("gutter.single.chart"), undefined);
    assert.equal(getEntryCatalogNode("gutter.single.separator_chart"), undefined);
    assert.equal(getEntryCatalogNode("gutter.single.chart.height"), undefined);
    const expectedHeightOrder = [
        "heightInput",
        "height_25%",
        "height_33%",
        "height_50%",
        "height_67%",
        "height_75%",
        "height_100%",
        "separator_1",
        "heightDrag",
        "separator_2",
        "default",
    ];

    ["gutter.single", "gutter.multi"].forEach((scope) => {
        const scopeChildren = getEntryCatalogChildren(scope);
        const widthIndex = scopeChildren.findIndex((item) => item.key === "width");
        const width = getEntryCatalogNode(`${scope}.width`);
        const height = getEntryCatalogNode(`${scope}.height`);

        assert.ok(0 <= widthIndex, scope);
        assert.equal(scopeChildren[widthIndex + 1]?.key, "height", scope);
        assert.deepEqual(height?.children?.map((item) => item.key), expectedHeightOrder, scope);
        assert.equal(height?.simple, width?.simple, scope);
        assert.deepEqual(height?.children?.map((item) => item.simple),
            width?.children?.map((item) => item.simple), scope);
        assert.deepEqual(height?.children?.map((item) => item.type),
            width?.children?.map((item) => item.type), scope);
    });
});

test("super block column insertion actions follow block insertion actions", () => {
    const keys = getEntryCatalogChildren("gutter.single").map((item) => item.key);
    const insertBeforeIndex = keys.indexOf("insertBefore");
    assert.deepEqual(keys.slice(insertBeforeIndex, insertBeforeIndex + 6), [
        "insertBefore",
        "insertAfter",
        "insertSuperBlockLeft",
        "insertSuperBlockRight",
        "createSuperBlockLeft",
        "createSuperBlockRight",
    ]);
});

test("table block width actions keep current-column and whole-table scopes together", () => {
    assert.deepEqual(getEntryCatalogChildren("gutter.single.table").slice(1, 5).map((item) => item.key), [
        "useDefaultWidth",
        "distributeAllColWidths",
        "useDefaultWidthForAllColumns",
        "tableFitWidth",
    ]);
});

test("table catalog follows the menu arrays and conditional declarations", () => {
    assert.equal(getEntryCatalogNode("gutter.single.table.tableHeight"), undefined);
    const inlineHeight = getEntryCatalogNode("inline.text.more.tableHeight");
    assert.deepEqual(inlineHeight.children.map(item => item.key),
        getEntryCatalogNode("gutter.single.height").children.map(item => item.key));
    for (const parent of ["gutter.single.table", "inline.text"]) {
        const keys = getEntryCatalogChildren(parent).map(item => item.key);
        assert.equal(keys.indexOf("insertTableHeaderRow") + 1, keys.indexOf("insertRowAbove"));
        assert.equal(getEntryCatalogNode(`${parent}.insertTableHeaderRow`).type, "entry");
    }
    for (const parent of ["gutter.single.table", "inline.text.more"]) {
        for (const action of ["pin", "unpin"]) {
            const column = getEntryCatalogNode(`${parent}.${action}TableHeaderColumn`);
            assert.equal(column.type, "entry");
            assert.equal(column.simple, getEntryCatalogNode(`${parent}.${action}TableHead`).simple);
        }
    }
    const source = readFileSync(resolve(process.cwd(), "src/menus/protyle.ts"), "utf8");
    const table = source.slice(source.indexOf("export const tableMenu ="));
    const pushedIDs = (array: string) => Array.from(table.matchAll(
        new RegExp(`${array}\\.push\\(\\{\\s*id: (?:"([^"]+)"|\\w+ \\? "([^"]+)" : "([^"]+)")`, "g"),
    )).flatMap(([, id, enabled, disabled]) => id ? [id] : [disabled, enabled]);
    const other = pushedIDs("otherMenus");
    const pinStart = other.indexOf("pinTableHead");
    assert.deepEqual(other.slice(pinStart, pinStart + 6), [
        "pinTableHead", "unpinTableHead", "pinTableHeaderColumn", "unpinTableHeaderColumn", "tableHeaderRow", "tableHeaderColumn",
    ]);
    const moves = pushedIDs("other2Menus");
    const inserts = pushedIDs("insertMenus");
    const removes = pushedIDs("removeMenus");
    assert.deepEqual(getEntryCatalogChildren("gutter.single.table").map(item => item.key), [
        ...other, "separator_insert", ...inserts, ...moves, "separator_delete", ...removes,
    ]);
    const alignment = table.slice(table.indexOf("const alignmentMenus"), table.indexOf("if (alignWholeTable)", table.indexOf("const alignmentMenus")));
    const alignmentIDs = Array.from(alignment.matchAll(/id: "([^"]+)"/g), match => match[1]);
    const inlineOther = other.filter(id => !["distributeAllColWidths", "useDefaultWidthForAllColumns", "transposeTable", "alignment"].includes(id));
    assert.match(table, /if \(!alignWholeTable\) \{\s*const height = createTableHeightMenu[\s\S]+?otherMenus\.push\(\{\.\.\.height, id: "tableHeight"\}\)/);
    inlineOther.splice(inlineOther.indexOf("pinTableHead"), 0, "tableHeight");
    assert.deepEqual(getEntryCatalogChildren("inline.text.more").map(item => item.key), [
        ...inlineOther,
        ...alignmentIDs, ...moves,
    ]);
    [...inserts, ...removes].forEach(id => assert.ok(getEntryCatalogNode(`inline.text.${id}`)));
    assert.match(source, /submenu: tableMenus\.otherMenus\.concat\(tableMenus\.other2Menus\)/);
});

test("conditional copy and image actions have configuration entries in menu order", () => {
    const common = ["copyBlockRef", "copyBlockEmbed", "copyProtocol", "copyProtocolInMd", "copyWebURL", "copyHPath"];
    assert.deepEqual(getEntryCatalogChildren("gutter.multi.copy").map(item => item.key), [
        ...common, "copyID", "copyText", "copyRichText", "copyPlainText", "copy", "duplicate",
    ]);
    assert.deepEqual(getEntryCatalogChildren("gutter.single.copy").map(item => item.key), [
        ...common, "copyAVID", "copyID", "copyText", "copyRichText", "copyPlainText", "copyAsPNG",
        "copyMirror", "copy", "duplicate", "duplicateMirror", "duplicateCompletely",
    ]);
    const image = getEntryCatalogChildren("inline.image").map(item => item.key);
    assert.deepEqual(image.slice(image.indexOf("separator_3")), [
        "separator_3", "openBy", "export", "shareAsset", "saveToGallery", "copyFile", "flashcardImageOcclusion", "copyAsPNG",
    ]);
    assert.deepEqual(getEntryCatalogChildren("gutter.single.assetVideo").map(item => item.key).slice(-4),
        ["export", "shareAsset", "saveToGallery", "copyFile"]);
    assert.deepEqual(getEntryCatalogChildren("inline.link").map(item => item.key).slice(-3), ["export", "shareAsset", "copyFile"]);
    assert.deepEqual(getEntryCatalogChildren("gutter.single.assetIFrame").map(item => item.key).slice(-2), ["openBy", "shareAsset"]);
    ["gutter.single.table.cancelMerged", "gutter.single.table.transposeTable", "inline.text.more.cancelMerged",
        "gutter.single.copy.copyMirror", "inline.image.openBy", "inline.image.shareAsset", "inline.link.shareAsset",
        "gutter.single.assetIFrame.shareAsset", "gutter.single.assetVideo.saveToGallery", "inline.image.saveToGallery"].forEach(path => {
        assert.equal(getEntryCatalogNode(path).type, "entry");
        assert.equal(getEntryCatalogNode(path).simple, true);
    });
});

test("code block actions follow the code block menu order", () => {
    assert.deepEqual(getEntryCatalogChildren("gutter.single.code").map((item) => item.key), [
        "md29",
        "md31",
        "md2",
        "md27",
        "saveCodeBlockAsFile",
    ]);
    assert.deepEqual(getEntryCatalogChildren("gutter.single.code.md29").map((item) => item.key), [
        "default",
        "tabSpaces0",
        "tabSpaces2",
        "tabSpaces4",
        "tabSpaces6",
        "tabSpaces8",
    ]);
});

test("multiple block heading transform follows the regular transform menu", () => {
    const children = getEntryCatalogChildren("gutter.multi");

    assert.deepEqual(children.slice(0, 3).map((item) => item.key), [
        "turnInto",
        "tWithSubtitle",
        "mergeSuperBlock",
    ]);
    assert.deepEqual(getEntryCatalogChildren("gutter.multi.tWithSubtitle").map((item) => item.key), [
        "heading1",
        "heading2",
        "heading3",
        "heading4",
        "heading5",
        "heading6",
    ]);
});

test("document loading actions follow the document menu order", () => {
    const children = getEntryCatalogChildren("document.more");
    const loadAllIndex = children.findIndex((item) => item.key === "loadAllContent");

    assert.ok(0 <= loadAllIndex);
    assert.equal(children[loadAllIndex + 1]?.key, "keepLazyLoad");
    assert.equal(children[loadAllIndex + 2]?.key, "separator_1");
});

test("document mode switch is a direct configurable entry", () => {
    const editMode = getEntryCatalogNode("document.more.editMode");
    assert.equal(editMode?.type, "entry");
    assert.equal(editMode?.simple, true);
    assert.equal(editMode?.children, undefined);
});

test("multiple document and notebook entries follow their document tree menus", () => {
    assert.deepEqual(getEntryCatalogChildren("docTree.panel").map((item) => item.key), [
        "newNotebook",
        "newEncryptedNotebook",
        "importNotebook",
        "rebuildDataIndex",
        "sort",
        "publishAccess",
    ]);
    assert.deepEqual(getEntryCatalogChildren("docTree.notebooks").map((item) => item.key), [
        "sort",
        "search",
        "replace",
        "separator_1",
        "close",
        "delete",
        "separator_2",
        "export",
    ]);
    assert.deepEqual(getEntryCatalogChildren("docTree.notebooks.export").map((item) => item.key), [
        "exportSiYuanZip",
        "exportMarkdown",
    ]);
    assert.ok(getEntryCatalogChildren("docTree.multi").some((item) => item.key === "delete"));
});

test("document multi-selection includes both pin actions before the existing separator", () => {
    const keys = getEntryCatalogChildren("docTree.multi").map(item => item.key);
    assert.deepEqual(keys.slice(keys.indexOf("delete"), keys.indexOf("separator_1") + 1),
        ["delete", "pinDoc", "unpinDoc", "separator_1"]);
    for (const key of ["pinDoc", "unpinDoc"]) {
        assert.equal(getEntryCatalogNode(`docTree.multi.${key}`)?.simple, true);
        assert.equal(getEntryCatalogDefaultVisibility(`docTree.multi.${key}`), true);
    }
});

test("pinned area has no configurable visibility switch", () => {
    assert.equal(getEntryCatalogNode("documentPanel.pinnedDocs"), undefined);
    assert.equal(getEntryCatalogNode("docTree.panel.pinnedDocs"), undefined);
    assert.equal(getEntryCatalogNode("dock.pinnedDocs"), undefined);
});

test("document tree configuration groups notebook scopes before document scopes", () => {
    const panelIndex = entryCatalog.findIndex((item) => item.key === "docTree.panel");
    assert.deepEqual(entryCatalog.slice(panelIndex, panelIndex + 5).map((item) => item.key), [
        "docTree.panel",
        "docTree.notebook",
        "docTree.notebooks",
        "docTree.document",
        "docTree.multi",
    ]);
});

test("tab menu catalog follows its conditional menu declarations", () => {
    assert.deepEqual(getEntryCatalogChildren("tab").map((item) => item.key), [
        "close",
        "closeOthers",
        "closeAll",
        "closeUnmodified",
        "closeLeft",
        "closeRight",
        "separator_1",
        "split",
        "copy",
        "pin",
        "unpin",
        "tabToWindow",
        "tabToMainWindow",
    ]);
    assert.deepEqual(getEntryCatalogChildren("tab.split").map((item) => item.key), [
        "splitLR",
        "splitMoveR",
        "splitTB",
        "splitMoveB",
        "unsplit",
        "unsplitAll",
    ]);
    assert.deepEqual(getEntryCatalogChildren("tab.copy").map((item) => item.key), [
        "copyBlockRef",
        "copyBlockEmbed",
        "copyProtocol",
        "copyProtocolInMd",
        "copyWebURL",
        "copyHPath",
        "copyID",
    ]);
});

test("tab menu is connected to its entry visibility scope", () => {
    const source = readFileSync(resolve(process.cwd(), "src/config/entryVisibility/runtime.ts"), "utf8");
    assert.match(source, /case Constants\.MENU_TAB:\s*return "tab";/);
});

test("configuration labels distinguish block scopes and size controls", () => {
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
            siyuan: {
                languages: {
                    editor: "Editor",
                    entryGutterMenu: "Block icon menu",
                    entrySingleBlock: "Single block",
                    entryMultipleBlocks: "Multiple blocks",
                    entryPixelWidth: "Pixel width",
                    entryPercentageWidth: "Percentage width",
                    entryPixelHeight: "Pixel height",
                    entryPercentageHeight: "Percentage height",
                    entryDock: "Dock",
                    height: "Height",
                    entryDocumentStatistics: "Document statistics",
                    tableBlock: "Table block",
                    databaseBlock: "Database block",
                    htmlBlock: "HTML block",
                },
            },
        },
    });
    try {
        assert.equal(getEntryCatalogSection("dock")?.label(), "Dock");
        assert.equal(getEntryCatalogSection("gutter.single")?.label(),
            "Editor - Block icon menu - Single block");
        assert.equal(getEntryCatalogSection("gutter.multi")?.label(),
            "Editor - Block icon menu - Multiple blocks");
        assert.equal(getEntryCatalogNode("gutter.single.width.widthInput")?.label(), "Pixel width");
        assert.equal(getEntryCatalogNode("gutter.single.width.widthDrag")?.label(), "Percentage width");
        assert.equal(getEntryCatalogNode("gutter.single.height")?.label(), "Height");
        assert.equal(getEntryCatalogNode("gutter.single.height.heightInput")?.label(), "Pixel height");
        assert.equal(getEntryCatalogNode("gutter.single.height.heightDrag")?.label(), "Percentage height");
        assert.equal(getEntryCatalogNode("gutter.multi.height.heightInput")?.label(), "Pixel height");
        assert.equal(getEntryCatalogNode("gutter.multi.height.heightDrag")?.label(), "Percentage height");
        assert.equal(getEntryCatalogNode("inline.image.height.heightInput")?.label(), "Pixel height");
        assert.equal(getEntryCatalogNode("inline.image.height.heightDrag")?.label(), "Percentage height");
        assert.equal(getEntryCatalogNode("document.more.docInfo")?.label(), "Document statistics");
        assert.equal(getEntryCatalogNode("gutter.single.table")?.label(), "Table block");
        assert.equal(getEntryCatalogNode("gutter.single.database")?.label(), "Database block");
        assert.equal(getEntryCatalogNode("gutter.single.html")?.label(), "HTML block");
        assert.equal(getEntryCatalogNode("gutter.single.turnInto.table")?.label(), "Table block");
        assert.equal(getEntryCatalogNode("gutter.multi.turnInto.table")?.label(), "Table block");
    } finally {
        if (windowDescriptor) {
            Object.defineProperty(globalThis, "window", windowDescriptor);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});

test("notebook pin entries follow settings and precede sorting", () => {
    const keys = getEntryCatalogChildren("docTree.notebook").map(item => item.key);
    assert.deepEqual(keys.slice(keys.indexOf("config"), keys.indexOf("sort") + 1),
        ["config", "pinDoc", "unpinDoc", "sort"]);
    for (const key of ["pinDoc", "unpinDoc"]) {
        assert.equal(getEntryCatalogNode(`docTree.notebook.${key}`)?.simple, true);
        assert.equal(getEntryCatalogNode(`docTree.notebook.${key}`)?.type, "entry");
    }
});

test("encrypted notebook cleanup follows replace and precedes close", () => {
    const keys = getEntryCatalogChildren("docTree.notebook").map(item => item.key);
    assert.deepEqual(keys.slice(keys.indexOf("replace"), keys.indexOf("close") + 1),
        ["replace", "cleanUnusedAssets", "separator_1", "close"]);
    assert.equal(getEntryCatalogNode("docTree.notebook.cleanUnusedAssets")?.simple, true);
});

test("document tree pin entries follow attributes and precede sorting", () => {
    const keys = getEntryCatalogChildren("docTree.document").map(item => item.key);
    assert.deepEqual(keys.slice(keys.indexOf("attr"), keys.indexOf("sort") + 1), ["attr", "pinDoc", "unpinDoc", "sort"]);
    for (const key of ["pinDoc", "unpinDoc"]) {
        assert.equal(getEntryCatalogNode(`docTree.document.${key}`)?.simple, true);
        assert.equal(getEntryCatalogNode(`docTree.document.${key}`)?.type, "entry");
    }
});

test("document tree creation entries match menu order and remain available in the Simple profile", () => {
    const entries = getEntryCatalogChildren("docTree.document");
    const creationKeys = ["newDocAbove", "newDocBelow", "newSiblingDoc"];
    assert.deepEqual(entries.slice(0, 6).map((item) => item.key), [
        "openDocument", ...creationKeys, "separator_1", "copy",
    ]);
    creationKeys.forEach((key) => {
        const entry = getEntryCatalogNode(`docTree.document.${key}`);
        assert.equal(entry?.type, "entry");
        assert.equal(entry?.simple, true);
    });
    assert.equal(entries[4].type, "separator");
    assert.equal(getEntryCatalogNode("docTree.documents.newSiblingDoc"), undefined);

    const source = readFileSync(resolve(process.cwd(), "src/menus/navigation.ts"), "utf8");
    const menuSource = source.slice(source.indexOf("export const initFileMenu"));
    const ids = Array.from(menuSource.matchAll(/id: "([^"]+)"/g), (match) => match[1]);
    const start = ids.indexOf("newDocAbove");
    assert.deepEqual(ids.slice(start, start + 5), [...creationKeys, "separator_1", "copy"]);
});

test("document tree sort menus follow their scope inheritance options", () => {
    const documentEntries = getEntryCatalogChildren("docTree.document");
    const attrIndex = documentEntries.findIndex((item) => item.key === "attr");
    assert.deepEqual(documentEntries.slice(attrIndex, attrIndex + 5).map((item) => item.key), [
        "attr",
        "pinDoc",
        "unpinDoc",
        "sort",
        "riffCard",
    ]);

    const commonSortEntries = [
        "fileNameASC",
        "fileNameDESC",
        "fileNameNatASC",
        "fileNameNatDESC",
        "separator_1",
        "createdASC",
        "createdDESC",
        "modifiedASC",
        "modifiedDESC",
        "separator_2",
        "refCountASC",
        "refCountDESC",
        "separator_3",
        "docSizeASC",
        "docSizeDESC",
        "separator_4",
        "subDocCountASC",
        "subDocCountDESC",
        "separator_5",
        "customSort",
    ];
    assert.deepEqual(getEntryCatalogChildren("docTree.panel.sort").map((item) => item.key), commonSortEntries);
    assert.deepEqual(getEntryCatalogChildren("docTree.notebooks.sort").map((item) => item.key), [
        ...commonSortEntries,
        "sortByFiletree",
    ]);
    assert.deepEqual(getEntryCatalogChildren("docTree.notebook.sort").map((item) => item.key), [
        ...commonSortEntries,
        "sortByFiletree",
    ]);
    assert.deepEqual(getEntryCatalogChildren("docTree.document.sort").map((item) => item.key), [
        ...commonSortEntries,
        "sortByParent",
    ]);
});

test("multiple document and notebook settings have distinct labels", () => {
    const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: {
            siyuan: {
                languages: {
                    agentCatDoc: "Document",
                    agentCatNotebook: "Notebook",
                    entryDocPanel: "Document panel",
                    more: "More",
                    multiSelect: "Multi-select",
                },
            },
        },
    });
    try {
        assert.equal(entryCatalog.find((item) => item.key === "docTree.multi")?.label(),
            "Document panel - Document - Multi-select - More");
        assert.equal(entryCatalog.find((item) => item.key === "docTree.notebooks")?.label(),
            "Document panel - Notebook - Multi-select - More");
    } finally {
        if (windowDescriptor) {
            Object.defineProperty(globalThis, "window", windowDescriptor);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    }
});

test("HTML attachment embedding follows rename in the link menu", () => {
    const children = getEntryCatalogChildren("inline.link");
    const renameIndex = children.findIndex((item) => item.key === "rename");
    assert.ok(renameIndex >= 0);
    assert.equal(children[renameIndex + 1]?.key, "embedHTMLFileBelow");
});

test("HTML file insertion follows general asset insertion", () => {
    const children = getEntryCatalogChildren("document.more");
    const insertAssetIndex = children.findIndex((item) => item.key === "insertAsset");

    assert.ok(0 <= insertAssetIndex);
    assert.equal(children[insertAssetIndex + 1]?.key, "insertHTMLFile");
});

test("copy as PNG is available for documents and single blocks", () => {
    const documentCopy = getEntryCatalogChildren("document.title.copy").map((item) => item.key);
    const blockCopy = getEntryCatalogChildren("gutter.single.copy").map((item) => item.key);
    assert.ok(getEntryCatalogNode("document.title.copy.copyAsPNG"));
    assert.ok(getEntryCatalogNode("gutter.single.copy.copyAsPNG"));
    assert.equal(getEntryCatalogNode("gutter.multi.copy.copyAsPNG"), undefined);
    assert.equal(documentCopy[documentCopy.indexOf("copyMarkdown") + 1], "copyAsPNG");
    assert.equal(blockCopy[blockCopy.indexOf("copyPlainText") + 1], "copyAsPNG");
});

test("simple profile follows the reviewed defaults", () => {
    const shown = [
        "document.title.copy.copyBlockEmbed",
        "document.title.copy.copyAsPNG",
        "document.title.export.exportTemplate",
        "document.title.export.exportImage",
        "gutter.single.addToAgent",
        "gutter.single.copy.copyAsPNG",
        "gutter.single.turnInto.code",
        "gutter.single.layout.alignTop",
        "gutter.single.layout.alignMiddle",
        "gutter.single.layout.alignBottom",
        "gutter.single.layout.useDefaultVerticalAlign",
        "gutter.single.table.tableHeaderRow",
        "gutter.single.table.tableHeaderColumn",
        "gutter.single.table.distributeAllColWidths",
        "gutter.single.table.useDefaultWidthForAllColumns",
        "gutter.single.table.tableFitWidth",
        "inline.text.more.tableFitWidth",
        "gutter.single.table.alignment.alignTop",
        "gutter.single.table.alignment.alignMiddle",
        "gutter.single.table.alignment.alignBottom",
        "gutter.single.table.alignment.useDefaultVerticalAlign",
        "inline.text.more.tableHeaderRow",
        "inline.text.more.tableHeaderColumn",
        "document.more.loadAllContent",
        "document.more.keepLazyLoad",
        "document.more.headingNumber",
        "docTree.notebook.sort.fileNameNatASC",
        "docTree.document.sort.fileNameNatASC",
        "docTree.document.sort.sortByParent",
    ];
    const hidden = [
        "document.title.copy.copyDoc",
        "document.title.copy.copyProtocol",
        "gutter.single.addToDatabase",
        "gutter.single.enterBack",
        "gutter.single.jumpTo",
        "gutter.single.wechatReminder",
        "document.more.netAssets2LocalAssets",
        "document.more.fullWidth",
        "docTree.notebook.sort.fileNameASC",
        "docTree.document.sort.fileNameASC",
        "inline.image.copyFile",
    ];
    shown.forEach((path) => assert.equal(getEntryCatalogNode(path)?.simple, true, path));
    hidden.forEach((path) => assert.equal(getEntryCatalogNode(path)?.simple, false, path));
});

test("list conversion groups list actions and keeps recursive entry identities", () => {
    for (const root of ["gutter.single", "gutter.multi"]) {
        const keys = getEntryCatalogChildren(`${root}.turnInto`).map(item => item.key);
        const start = keys.indexOf("removeList");
        assert.deepEqual(keys.slice(start, start + (root === "gutter.single" ? 6 : 5)), [
            "removeList", "list", "orderedList", "check",
            ...(root === "gutter.single" ? ["listMindmap"] : []), "includeSublists",
        ]);
        const children = getEntryCatalogChildren(`${root}.turnInto.includeSublists`);
        assert.deepEqual(children.map(item => item.key), [
            "recursiveRemoveList", "recursiveList", "recursiveOrderedList", "recursiveCheck", "recursiveParagraph",
        ]);
        assert.equal(children[0].simple, true);
    }
});

test("entry catalog resolves navigation columns for deeply nested entries", () => {
    assert.equal(getEntryCatalogSection("gutter.single"), entryCatalog.find((item) => item.key === "gutter.single"));
    assert.deepEqual(getEntryCatalogPathChain("gutter.single",
        "gutter.single.turnInto.includeSublists.recursiveParagraph"), [
        "gutter.single.turnInto",
        "gutter.single.turnInto.includeSublists",
        "gutter.single.turnInto.includeSublists.recursiveParagraph",
    ]);
    assert.deepEqual(getEntryCatalogPathChain("document.title",
        "gutter.single.turnInto.includeSublists.recursiveParagraph"), []);
    assert.deepEqual(getEntryCatalogPathChain("gutter.single", "gutter.single.missing"), []);
});
test("database block menu groups actions after its stable separator", () => {
    const children = getEntryCatalogChildren("gutter.single");
    const index = children.findIndex(item => item.key === "database");
    assert.equal(children[index - 1].key, "separator_exportCSV");
    assert.equal(children[index - 1].type, "separator");
    assert.equal(children[index].simple, true);
    assert.deepEqual(getEntryCatalogChildren("gutter.single.database").map(item => item.key),
        ["exportCSV", "showDatabaseInFolder"]);
    assert.equal(getEntryCatalogNode("gutter.single.exportCSV"), undefined);
    assert.equal(getEntryCatalogNode("gutter.single.showDatabaseInFolder"), undefined);
    const source = readFileSync(resolve(process.cwd(), "src/protyle/gutter/index.ts"), "utf8");
    const section = source.slice(source.indexOf("const submenu: IMenu[] = [];", source.indexOf('type === "NodeAttributeView"')));
    assert.ok(section.indexOf('id: "exportCSV"') < section.indexOf('id: "showDatabaseInFolder"'));
});


test("the built-in Markdown asset action has a stable nested link menu identity", () => {
    assert.ok(getEntryCatalogNode("inline.link.openBy.openMarkdownEditor"));
    assert.deepEqual(getEntryCatalogChildren("inline.link.openBy").map(item => item.key), ["openMarkdownEditor"]);
});

test("card creation submenu includes block cards and follows its parent profile", () => {
    const paths = getEntryPaths().filter(path => path.endsWith(".addToDeck"));
    assert.equal(paths.length, 3);
    for (const path of paths) {
        const parent = getEntryCatalogNode(path);
        const children = getEntryCatalogChildren(path);
        assert.deepEqual(children.map(item => item.key), ["quickMakeCard", "basic", "advanced"]);
        for (const child of children) {
            assert.equal(child.type, "entry");
            assert.equal(child.simple, parent.simple);
            assert.equal(getEntryParentPath(path + "." + child.key), path);
        }
    }
});

test("workspace and document flashcard menus give global and scoped actions separate paths", t => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {configurable: true, value: {siyuan: {languages: {}}}});
    t.after(() => {
        if (descriptor) {
            Object.defineProperty(globalThis, "window", descriptor);
        } else {
            Reflect.deleteProperty(globalThis, "window");
        }
    });
    const path = "mainMenu.riffCard";
    assert.equal(getEntryCatalogNode(path + ".spaceRepetition").label(), "flashcardReviewPreferredDeck");
    assert.deepEqual(getEntryCatalogChildren(path).map(item => item.key),
        ["spaceRepetition", "flashcardReviewAll", "resumeReview", "chooseDeck", "manage", "reviewSets", "manageTags", "presets", "statistics", "anki"]);
    const choose = getEntryCatalogNode(path + ".chooseDeck");
    assert.equal(choose.label(), "flashcardChooseDeck");
    assert.equal(choose.type, "entry");
    assert.equal(choose.simple, true);
    const tags = getEntryCatalogNode(path + ".manageTags");
    assert.equal(tags.label(), "flashcardManageTags");
    assert.equal(tags.type, "entry");
    assert.equal(tags.simple, true);
    assert.equal(isEntryOrderSortable(path), true);
    for (const parent of ["docTree.document.riffCard", "document.title.riffCard"]) {
        assert.deepEqual(getEntryCatalogChildren(parent).map(item => item.key), [
            "spaceRepetition", "manage", "flashcardReviewDocumentTree",
            "flashcardStatisticsDocumentTree", "flashcardScopeSettings", "addToDeck", "removeCard",
        ]);
    }
    assert.deepEqual(getEntryCatalogChildren("docTree.notebook.riffCard").map(item => item.key),
        ["spaceRepetition", "flashcardSessionMode", "manage", "statistics", "flashcardScopeSettings"]);
});

test("block flashcards share one menu with creation, scope actions and removal separated", () => {
    for (const scope of ["single", "multi"]) {
        const parent = "gutter." + scope;
        const path = parent + ".riffCard";
        const entries = getEntryCatalogChildren(parent).map(item => item.key);
        assert.ok(!entries.some(key => ["addToDeck", "flashcardManagement", "flashcardManageSelectedBlocks", "removeCard"].includes(key)));
        assert.equal(entries.filter(key => key === "riffCard").length, 1);
        assert.equal(getEntryCatalogNode(path).simple, false);
        const actions = getEntryCatalogChildren(path);
        assert.deepEqual(actions.map(item => item.key), ["quickMakeCard", "basic", "advanced", "separator_manage",
            ...(scope === "single" ? ["flashcardReviewSubtree", "flashcardManageSubtree"] : ["flashcardManageSelectedBlocks"]),
            "separator_remove", "removeCard"]);
        for (const item of actions) {
            assert.equal(item.type, item.key.startsWith("separator_") ? "separator" : "entry");
            if (item.type === "entry") { assert.equal(item.simple, false); }
            assert.equal(getEntryParentPath(path + "." + item.key), path);
        }
    }
});
