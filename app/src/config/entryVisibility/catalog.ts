import {IMAGE_OCR_MENU} from "../../menus/declarations/imageOCRMenu";
import {declaredMenuCatalog} from "../../menus/declarations/menuDeclaration";
import {CODE_TAB_SPACE_VALUES, getCodeTabSpacesLabel} from "../../protyle/wysiwyg/codeBlockUtil";
import {orderGutterTurnIntoItems} from "../../protyle/gutter/turnIntoMenu";
import {CALLOUT_PRESETS} from "../../protyle/wysiwyg/calloutType";
import {
    DESKTOP_TOOLBAR_ENTRIES,
    getToolbarEntryId,
    getToolbarEntryLabel,
    IToolbarCatalogEntry,
    MOBILE_TOOLBAR_NAMES,
    TOOLBAR_ENTRY_ROOT_PATH,
} from "../../protyle/toolbar/defaults";
import {mergeEntryOrderPreservingUnknown} from "./order";
import {getMobileToolbarActionKey, MOBILE_TOOLBAR_ACTIONS, MOBILE_TOOLBAR_INSERTS} from "../../mobile/util/toolbarActions";
import {getPluginDockEntryKey} from "../../plugin/dockKey";
import {
    getLegacyPluginTopBarEntryKey,
    getPluginTopBarEntryKey,
    isPluginTopBarEntryKey,
} from "../../plugin/topBarKey";
import {MOBILE_TOOLBAR_CONTEXT_KEYS} from "./mobileToolbarContext";
import {FLASHCARD_SLASH_TYPES} from "../../card/flashcardV2AuthoringTypes";
import type {IBreadcrumbButtonCatalogEntry} from "../../plugin/breadcrumbButtonRegistry";

export {getPluginDockEntryKey} from "../../plugin/dockKey";
export {getLegacyPluginTopBarEntryKey, getPluginTopBarEntryKey} from "../../plugin/topBarKey";

export interface IEntryCatalogNode {
    key: string;
    label: () => string;
    simple: boolean;
    type: "entry" | "separator";
    displayChildrenDirectly?: boolean;
    sortable?: boolean;
    fixed?: boolean;
    defaultVisible?: () => boolean;
    simpleDefaultVisible?: boolean;
    customDefaultVisible?: boolean;
    children?: IEntryCatalogNode[];
}

export interface IEntryCatalogSection {
    key: string;
    label: () => string;
    sortable?: boolean;
    children: IEntryCatalogNode[];
}

const lang = (key: string) => () => window.siyuan.languages[key] || key;
const literal = (value: string) => () => value;
const location = (...labels: Array<() => string>) => () => labels.map((label) => label()).join(" - ");
const node = (key: string, label: () => string, simple = true, children?: IEntryCatalogNode[],
              sortable?: boolean, options?: Pick<IEntryCatalogNode,
                  "defaultVisible" | "simpleDefaultVisible" | "customDefaultVisible" | "fixed">): IEntryCatalogNode => ({
    key,
    label,
    simple,
    type: "entry",
    children,
    sortable,
    ...options,
});
const separator = (key: string): IEntryCatalogNode => ({
    key,
    label: () => "",
    simple: true,
    type: "separator",
});
const fixed = (key: string, label: () => string): IEntryCatalogNode =>
    node(key, label, true, undefined, undefined, {fixed: true});

const codeTabSpacesChildren = () => [
    node("default", () => `${window.siyuan.languages.default} (${getCodeTabSpacesLabel(window.siyuan.config.editor.codeTabSpaces)})`),
    ...CODE_TAB_SPACE_VALUES.map((value) => node(`tabSpaces${value}`, () => getCodeTabSpacesLabel(value))),
];

const copyChildren = () => [
    node("copyBlockRef", lang("copyBlockRef")),
    node("copyBlockEmbed", lang("copyBlockEmbed")),
    node("copyProtocol", lang("copyProtocol"), false),
    node("copyProtocolInMd", lang("copyProtocolInMd"), false),
    node("copyWebURL", lang("copyWebURL"), false),
    node("copyHPath", lang("copyHPath"), false),
    node("copyID", lang("copyID"), false),
];

const sortChildren = (inheritKey?: "sortByFiletree" | "sortByParent") => [
    node("fileNameASC", lang("fileNameASC"), false),
    node("fileNameDESC", lang("fileNameDESC"), false),
    node("fileNameNatASC", lang("fileNameNatASC")),
    node("fileNameNatDESC", lang("fileNameNatDESC")),
    separator("separator_1"),
    node("createdASC", lang("createdASC")),
    node("createdDESC", lang("createdDESC")),
    node("modifiedASC", lang("modifiedASC")),
    node("modifiedDESC", lang("modifiedDESC")),
    separator("separator_2"),
    node("refCountASC", lang("refCountASC")),
    node("refCountDESC", lang("refCountDESC")),
    separator("separator_3"),
    node("docSizeASC", lang("docSizeASC")),
    node("docSizeDESC", lang("docSizeDESC")),
    separator("separator_4"),
    node("subDocCountASC", lang("subDocCountASC")),
    node("subDocCountDESC", lang("subDocCountDESC")),
    separator("separator_5"),
    node("customSort", lang("customSort")),
    ...(inheritKey ? [node(inheritKey, lang(inheritKey))] : []),
];

const exportChildren = () => [
    node("exportTemplate", lang("template")),
    node("exportSiYuanZip", literal("SiYuan .sy.zip")),
    node("exportMarkdown", literal("Markdown .zip")),
    node("exportImage", lang("image")),
    node("exportPDF", literal("PDF")),
    node("exportHTML_SiYuan", literal("HTML (SiYuan)"), false),
    node("exportHTML_Markdown", literal("HTML (Markdown)"), false),
    node("exportWord", literal("Word .docx")),
    node("exportMore", lang("more"), false, [
        node("exportReStructuredText", literal("reStructuredText"), false),
        node("exportAsciiDoc", literal("AsciiDoc"), false),
        node("exportTextile", literal("Textile"), false),
        node("exportOPML", literal("OPML"), false),
        node("exportOrgMode", literal("Org-Mode"), false),
        node("exportMediaWiki", literal("MediaWiki"), false),
        node("exportODT", literal("ODT"), false),
        node("exportRTF", literal("RTF"), false),
        node("exportEPUB", literal("EPUB"), false),
    ]),
];

const openChildren = () => [
    node("insertRight", lang("insertRight")),
    node("insertBottom", lang("insertBottom")),
    node("openInNewTab", lang("openInNewTab")),
    node("openByNewWindow", lang("openByNewWindow")),
    separator("separator_1"),
    node("preview", lang("preview")),
    separator("separator_2"),
    node("showInFolder", lang("showInFolder")),
];

const importChildren = () => [
    node("importSiYuanZip", literal("SiYuan .sy.zip")),
    node("importMarkdownZip", literal("Markdown .zip")),
    node("importMarkdownDoc", () => `Markdown ${window.siyuan.languages.doc}`),
    node("importMarkdownFolder", () => `Markdown ${window.siyuan.languages.folder}`),
];

const flashcardCreationItems = (simple: boolean) => [
    node("quickMakeCard", lang("flashcardBlockCard"), simple),
    node("basic", lang("flashcardQA"), simple),
    node("advanced", lang("configGroupAdvanced"), simple),
];

const flashcardCreationEntry = (simple = true) =>
    node("addToDeck", lang("configGroupCardCreation"), simple, flashcardCreationItems(simple));

const flashcardBlockEntry = (multi: boolean) => node("riffCard", lang("riffCard"), false, [
    ...flashcardCreationItems(false),
    separator("separator_manage"),
    ...(multi ? [node("flashcardManageSelectedBlocks", lang("flashcardManageSelectedBlocks"), false)] : [
        node("flashcardReviewSubtree", lang("flashcardReviewCards"), false),
        node("flashcardManageSubtree", lang("flashcardManageCards"), false),
    ]),
    separator("separator_remove"),
    node("removeCard", lang("removeCard"), false),
]);

const flashcardDocumentScopeEntries = () => [
    node("flashcardReviewDocumentTree", lang("flashcardCustomReview"), false),
    node("flashcardStatisticsDocumentTree", lang("flashcardStatisticsDocumentTree"), false),
    node("flashcardScopeSettings", lang("flashcardDocumentSettings"), false),
];

const docTreeCommon = (multi = false) => [
    node("copy", lang("copy"), true, [...copyChildren(), node("duplicate", lang("duplicateCopy")),
        ...(!multi ? [node("duplicateTree", lang("duplicateDocTree"))] : [])]),
    node("move", lang("move")),
    node("addToDatabase", lang("addToDatabase"), false),
    node("delete", lang("delete")),
    node("riffCard", lang("riffCard"), false, [
        node("spaceRepetition", lang("flashcardReviewDocument")),
        node("manage", lang("flashcardManageDocument")),
        ...(!multi ? flashcardDocumentScopeEntries() : []),
        flashcardCreationEntry(),
        node("removeCard", lang("removeCard")),
    ]),
    node("openBy", lang("openBy"), true, openChildren()),
    node("export", lang("export"), true, multi ? [
        node("exportSiYuanZip", literal("SiYuan .sy.zip")),
        node("exportMarkdown", literal("Markdown .zip")),
    ] : exportChildren()),
];

const docTreeDocument = () => {
    const [copy, move, addToDatabase, remove, riffCard, openBy, exportEntry] = docTreeCommon();
    return [
        node("openDocument", lang("openDocument")),
        node("newDocAbove", lang("newDocAbove")),
        node("newDocBelow", lang("newDocBelow")),
        node("newSiblingDoc", lang("newSiblingDoc")),
        separator("separator_1"),
        copy,
        move,
        addToDatabase,
        remove,
        separator("separator_2"),
        node("rename", lang("rename")),
        node("attr", lang("attr")),
        node("pinDoc", lang("pinDoc")),
        node("unpinDoc", lang("unpinDoc")),
        node("sort", lang("sort"), true, sortChildren("sortByParent")),
        riffCard,
        node("search", lang("search")),
        node("replace", lang("replace")),
        separator("separator_3"),
        openBy,
        node("fileHistory", lang("dataHistory")),
        node("import", lang("import"), true, importChildren()),
        exportEntry,
    ];
};

const docTreeMultiple = () => {
    const [copy, move, addToDatabase, remove, riffCard, openBy, exportEntry] = docTreeCommon(true);
    return [copy, move, addToDatabase, remove, node("pinDoc", lang("pinDoc")), node("unpinDoc", lang("unpinDoc")), separator("separator_1"), riffCard,
        separator("separator_2"), openBy, exportEntry];
};

const gutterCopyChildren = (single = false) => [
    ...copyChildren().slice(0, 6),
    ...(single ? [node("copyAVID", lang("copyAVID"))] : []),
    ...copyChildren().slice(6),
    node("copyText", lang("copyText")),
    node("copyRichText", lang("copyRichText")),
    node("copyPlainText", lang("copyPlainText")),
    ...(single ? [node("copyAsPNG", lang("copyAsPNG"))] : []),
    ...(single ? [node("copyMirror", lang("copyMirror"))] : []),
    node("copy", lang("copy")),
    node("duplicate", lang("duplicateCopy")),
    ...(single ? [
        node("duplicateMirror", lang("duplicateMirror")),
        node("duplicateCompletely", lang("duplicateCompletely")),
    ] : []),
];

const gutterTurnInto = (multi: boolean) => node("turnInto", lang("turnInto"), true, orderGutterTurnIntoItems([
        node("removeList", lang("removeList")),
        node("list", lang("list")),
        node("orderedList", lang("ordered-list")),
        node("check", lang("check")),
        ...(!multi ? [node("listMindmap", lang("mindmap"))] : []),
        node("includeSublists", lang("includeSublists"), true, [
            node("recursiveRemoveList", lang("removeList")),
            node("recursiveList", lang("list")),
            node("recursiveOrderedList", lang("ordered-list")),
            node("recursiveCheck", lang("check")),
            node("recursiveParagraph", lang("paragraph")),
        ]),
        node("paragraph", lang("paragraph")),
        node("quote", lang("quote")),
        node("callout", lang("callout")),
        ...CALLOUT_PRESETS.map(item => node(item.id, location(lang("callout"), literal(item.title)))),
        node("calloutCustom", location(lang("callout"), () => `${window.siyuan.languages.custom}...`)),
        ...(!multi ? [node("tabs", lang("tabs"))] : []),
        node("heading1", lang("heading1")),
        node("heading2", lang("heading2")),
        node("heading3", lang("heading3")),
        node("heading4", lang("heading4")),
        node("heading5", lang("heading5")),
        node("heading6", lang("heading6")),
        ...(!multi ? [node("superBlock", lang("superBlock"))] : []),
        node("code", lang("code")),
        node("table", lang("tableBlock")),
        node("line", lang("line")),
        node("math", lang("math")),
    ], item => item.key));

const gutterHeadingTransform = () => node("tWithSubtitle", lang("tWithSubtitle"), true, [
    node("heading1", lang("heading1")),
    node("heading2", lang("heading2")),
    node("heading3", lang("heading3")),
    node("heading4", lang("heading4")),
    node("heading5", lang("heading5")),
    node("heading6", lang("heading6")),
]);

const gutterLayout = (includeSuperBlockAlignment = false) => node("layout", lang("layout"), true, [
    node("alignLeft", lang("alignLeft")),
    node("alignCenter", lang("alignCenter")),
    node("alignRight", lang("alignRight")),
    node("justify", lang("justify")),
    separator("separator_1"),
    ...(includeSuperBlockAlignment ? [
        node("alignTop", lang("alignTop")),
        node("alignMiddle", lang("alignMiddle")),
        node("alignBottom", lang("alignBottom")),
        node("useDefaultVerticalAlign", lang("useDefaultVerticalAlign")),
        separator("separator_verticalAlign"),
    ] : []),
    node("ltr", lang("ltr")),
    node("rtl", lang("rtl")),
    separator("separator_2"),
    node("clearFontStyle", lang("clearFontStyle")),
]);

const gutterWidth = () => node("width", lang("width"), true, [
    node("widthInput", lang("entryPixelWidth")),
    node("width_25%", literal("25%")),
    node("width_33%", literal("33%")),
    node("width_50%", literal("50%")),
    node("width_67%", literal("67%")),
    node("width_75%", literal("75%")),
    node("width_100%", literal("100%")),
    separator("separator_1"),
    node("widthDrag", lang("entryPercentageWidth")),
    separator("separator_2"),
    node("default", lang("default")),
]);

const gutterHeight = (id = "height") => node(id, lang("height"), true, [
    node("heightInput", lang("entryPixelHeight")),
    node("height_25%", literal("25%")),
    node("height_33%", literal("33%")),
    node("height_50%", literal("50%")),
    node("height_67%", literal("67%")),
    node("height_75%", literal("75%")),
    node("height_100%", literal("100%")),
    separator("separator_1"),
    node("heightDrag", lang("entryPercentageHeight")),
    separator("separator_2"),
    node("default", lang("default")),
]);

const gutterTable = () => node("table", lang("tableBlock"), true, [
    node("cancelMerged", lang("cancelMerged")),
    node("useDefaultWidth", lang("useDefaultWidth")),
    node("distributeAllColWidths", lang("distributeAllColWidths")),
    node("useDefaultWidthForAllColumns", lang("useDefaultWidthForAllColumns")),
    node("tableFitWidth", lang("tableFitWidth")),
    node("pinTableHead", lang("pinTableHead")),
    node("unpinTableHead", lang("unpinTableHead")),
    node("pinTableHeaderColumn", lang("pinTableHeaderColumn")),
    node("unpinTableHeaderColumn", lang("unpinTableHeaderColumn")),
    node("tableHeaderRow", lang("tableHeaderRow")),
    node("tableHeaderColumn", lang("tableHeaderColumn")),
    node("title", lang("title")),
    node("transposeTable", lang("transposeTable")),
    separator("separator_1"),
    node("alignment", lang("alignment"), true, [
        node("alignLeft", lang("alignLeft")),
        node("alignCenter", lang("alignCenter")),
        node("alignRight", lang("alignRight")),
        node("useDefaultAlign", lang("useDefaultAlign")),
        separator("separator_verticalAlign"),
        node("alignTop", lang("alignTop")),
        node("alignMiddle", lang("alignMiddle")),
        node("alignBottom", lang("alignBottom")),
        node("useDefaultVerticalAlign", lang("useDefaultVerticalAlign")),
    ]),
    separator("separator_insert"),
    node("insertTableHeaderRow", lang("insertTableHeaderRow")),
    node("insertRowAbove", lang("insertRowAbove")),
    node("insertRowBelow", lang("insertRowBelow")),
    node("insertColumnLeft", lang("insertColumnLeft")),
    node("insertColumnRight", lang("insertColumnRight")),
    separator("separator_2"),
    node("moveToUp", lang("moveToUp")),
    node("moveToDown", lang("moveToDown")),
    node("moveToLeft", lang("moveToLeft")),
    node("moveToRight", lang("moveToRight")),
    separator("separator_delete"),
    node("deleteRow", lang("delete-row")),
    node("deleteColumn", lang("delete-column")),
]);

const gutterBase = (multi: boolean) => [
    gutterTurnInto(multi),
    ...(multi ? [gutterHeadingTransform(), node("mergeSuperBlock", () => `${window.siyuan.languages.merge} ${window.siyuan.languages.superBlock}`, true, [
        node("hLayout", lang("hLayout")),
        node("vLayout", lang("vLayout")),
    ])] : []),
    node("ai", lang("aiEdit")),
    node("copy", lang("copy"), true, gutterCopyChildren(!multi)),
    node("cut", lang("cut")),
    node("move", lang("move")),
    node("addToDatabase", lang("addToDatabase"), false),
    node("addToAgent", lang("addToAgent")),
    node("delete", lang("delete")),
];

const gutterMultiple = () => [
    ...gutterBase(true),
    separator("separator_appearance"),
    node("appearance", lang("appearance")),
    gutterLayout(),
    gutterWidth(),
    gutterHeight(),
    separator("separator_quickMakeCard"),
    flashcardBlockEntry(true),
];

const gutterSingle = () => [
    ...gutterBase(false),
    separator("separator_listBlock"),
    node("listBlock", () => `${lang("listBlock")()} / ${lang("listItem")()}`, true, [
        node("taskStatusTodo", lang("taskStatusTodo")),
        node("taskStatusInProgress", lang("taskStatusInProgress")),
        node("taskStatusDone", lang("taskStatusDone")),
        node("taskStatusCanceled", lang("taskStatusCanceled")),
        node("customTaskStatus", lang("customTaskStatus")),
        separator("separator_taskStatus"),
        node("orderedListStart", lang("orderedListStart")),
        node("continueListNumbering", lang("continueListNumbering")),
        separator("separator_numbering"),
        node("prependListItem", lang("prependListItem")),
        node("appendListItem", lang("appendListItem")),
    ]),
    separator("separator_tabs"),
    node("tabs", lang("tabs"), true, [
        node("tabsPositionTop", lang("tabsPositionTop")),
        node("tabsPositionLeft", lang("tabsPositionLeft")),
        node("tabsPositionWrap", lang("tabsPositionWrap")),
        separator("separator_tabsTask"),
        node("tabsTask", lang("task")),
    ]),
    separator("separator_cancelSuperBlock"),
    node("superBlock", lang("superBlock"), true, [
        node("cancelSuperBlock", () => `${window.siyuan.languages.cancel} ${window.siyuan.languages.superBlock}`),
        node("turnIntoVLayout", () => `${window.siyuan.languages.turnInto} ${window.siyuan.languages.vLayout}`),
        node("turnIntoHLayout", () => `${window.siyuan.languages.turnInto} ${window.siyuan.languages.hLayout}`),
        node("prependSuperBlockColumn", lang("prependSuperBlockColumn")),
        node("prependSuperBlockChild", lang("prependSuperBlockChild")),
        node("appendSuperBlockColumn", lang("appendSuperBlockColumn")),
        node("appendSuperBlockChild", lang("appendSuperBlockChild")),
    ]),
    separator("separator_code"),
    node("code", lang("code"), true, [
        node("md29", lang("md29"), true, codeTabSpacesChildren()),
        node("md31", lang("md31")),
        node("md2", lang("md2")),
        node("md27", lang("md27")),
        node("saveCodeBlockAsFile", lang("saveCodeBlockAsFile")),
    ]),
    separator("separator_table"),
    gutterTable(),
    separator("separator_exportCSV"),
    node("database", lang("databaseBlock"), true, [
        node("exportCSV", () => `${window.siyuan.languages.export} CSV`),
        node("showDatabaseInFolder", lang("showInFolder")),
    ]),
    separator("separator_VideoOrAudio"),
    node("assetVideo", location(lang("video"), lang("assets")), true, [
        node("asset", lang("assets")),
        node("loop", lang("videoLoop")),
        separator("separator_rename"),
        node("rename", lang("rename")),
        node("openBy", lang("openBy")),
        node("export", lang("export")),
        node("shareAsset", lang("shareAsset")),
        node("saveToGallery", lang("saveToGallery")),
        node("copyFile", lang("copyFile")),
    ]),
    node("assetAudio", location(lang("audio"), lang("assets")), true, [
        node("asset", lang("assets")),
        separator("separator_rename"),
        node("rename", lang("rename")),
        node("openBy", lang("openBy")),
        node("export", lang("export")),
        node("shareAsset", lang("shareAsset")),
        node("copyFile", lang("copyFile")),
    ]),
    separator("separator_IFrame"),
    node("assetIFrame", location(literal("IFrame"), lang("assets")), true, [
        node("asset", lang("assets")),
        separator("separator_openBy"),
        node("openBy", lang("openBy")),
        node("shareAsset", lang("shareAsset")),
    ]),
    separator("separator_html"),
    node("html", lang("htmlBlock")),
    separator("separator_blockEmbed"),
    node("blockEmbed", lang("blockEmbed"), true, [
        node("refresh", lang("refresh")),
        node("update", lang("update")),
        node("refPopover", lang("refPopover")),
        separator("separator_breadcrumb"),
        ...["embedBlockBreadcrumb", "embedBlockBreadcrumbParentPath"].map(key => node(key, lang(key), true, [
            node("enable", lang("enable")),
            node("disable", lang("disable")),
            node("default", lang("default")),
        ])),
        node("headingEmbedMode", lang("headingEmbedMode"), true, [
            node("showHeadingWithBlocks", lang("showHeadingWithBlocks")),
            node("showHeadingOnlyTitle", lang("showHeadingOnlyTitle")),
            node("showHeadingOnlyBlocks", lang("showHeadingOnlyBlocks")),
            node("default", lang("default")),
        ]),
        node("embedHeadingLevel", lang("embedHeadingLevel"), true, [
            node("auto", lang("embedHeadingLevelPreserve")),
            ...[1, 2, 3, 4, 5, 6].map(level => node(`heading${level}`, lang(`heading${level}`))),
        ]),
        separator("separator_conversion"),
        node("convertToBlocks", lang("embedToBlocks")),
        node("convertToReferences", lang("embedToReferences")),
    ]),
    separator("separator_1"),
    gutterHeadingTransform(),
    node("copyHeadings1", () => `${window.siyuan.languages.copy} ${window.siyuan.languages.headings1}`),
    node("cutHeadings1", () => `${window.siyuan.languages.cut} ${window.siyuan.languages.headings1}`),
    node("deleteHeadings1", () => `${window.siyuan.languages.delete} ${window.siyuan.languages.headings1}`),
    separator("separator_2"),
    node("enter", lang("enter")),
    node("enterBack", lang("enterBack"), false),
    node("insertBefore", lang("insertBefore")),
    node("insertAfter", lang("insertAfter")),
    node("insertSuperBlockLeft", lang("insertSuperBlockLeft")),
    node("insertSuperBlockRight", lang("insertSuperBlockRight")),
    node("createSuperBlockLeft", lang("createSuperBlockLeft")),
    node("createSuperBlockRight", lang("createSuperBlockRight")),
    node("jumpTo", lang("jumpTo"), false, [
        node("jumpToParentPrev", lang("jumpToParentPrev"), false),
        node("jumpToParentNext", lang("jumpToParentNext"), false),
        node("jumpToParent", lang("jumpToParent"), false),
    ]),
    separator("separator_3"),
    node("fold", lang("fold")),
    node("foldChildHeadings", lang("foldChildHeadings")),
    node("foldSiblingHeadings", lang("foldSiblingHeadings")),
    node("foldRecursive", lang("foldRecursive")),
    node("attr", lang("attr")),
    node("appearance", lang("appearance")),
    gutterLayout(true),
    gutterWidth(),
    gutterHeight(),
    separator("separator_4"),
    node("wechatReminder", lang("wechatReminder"), false),
    flashcardBlockEntry(false),
    separator("separator_5"),
    node("updateAndCreatedAt", () => `${window.siyuan.languages.modifiedAt} / ${window.siyuan.languages.createdAt}`, false),
];

export const SLASH_MENU_ROOT_PATH = "editor.slash.menu";
export const SLASH_MENU_FREQUENT_PATH = `${SLASH_MENU_ROOT_PATH}.frequent`;

// 共享工具栏声明决定目录默认顺序，块类型位于首位，字体和字号位于外观之前。
// 移动端操作按钮复用统一声明，复制和剪切由悬浮工具栏提供，显隐和排序使用已有配置标识。
const toolbarBuiltinChildren = [
    ...MOBILE_TOOLBAR_ACTIONS.map(item => node(getMobileToolbarActionKey(item.name), lang(item.lang),
        item.defaultVisible !== false, undefined, undefined, item.defaultVisible === false ?
            {defaultVisible: () => false, customDefaultVisible: false} : undefined)),
    separator("mobile-separator"),
    ...DESKTOP_TOOLBAR_ENTRIES.map((item) => {
        if (item.separator) {
            return separator(item.key);
        }
        const fontControl = ["font-family", "font-size"].includes(item.key);
        const advancedFormat = ["sup", "sub", "kbd", "inline-math"].includes(item.key);
        return node(item.key, lang(item.lang), !fontControl && !advancedFormat, undefined, undefined,
            fontControl ? {
                defaultVisible: () => typeof window === "undefined" || !window.siyuan.mobile,
                customDefaultVisible: false,
            } : undefined);
    }),
    ...MOBILE_TOOLBAR_INSERTS.map(item => node(getMobileToolbarActionKey(item.name), lang(item.lang), false,
        undefined, undefined, {defaultVisible: () => false, customDefaultVisible: false})),
];
const toolbarBuiltinNodeMap = new Map(toolbarBuiltinChildren.map((item) => [item.key, item]));

const mobileToolbarContexts = (children: IEntryCatalogNode[]) => MOBILE_TOOLBAR_CONTEXT_KEYS.map((key) => {
    const selection = key === "mobile-selection";
    const entries = children.filter(item => item.type === "separator" || item.key.startsWith("plugin:") ||
        (selection ? MOBILE_TOOLBAR_NAMES.includes(item.key) :
            item.key.startsWith("mobile-") || ["block-type", "block-ref"].includes(item.key)))
        .map(item => !selection && item.key === "block-ref" ? {...item,
            defaultVisible: () => false, customDefaultVisible: false} : item);
    return node(key, lang(selection ? "mobileToolbarTextSelection" : "mobileToolbarNoSelection"), true,
        normalizeToolbarCatalogSeparators(entries), true, {fixed: true});
});

const slashMenuBuiltinChildren = [
    node("frequent", lang("slashMenuFrequent"), false),
    node("template", lang("template")),
    node("widget", lang("widget")),
    node("assets", lang("assets")),
    node("ref", lang("ref")),
    node("blockEmbed", lang("blockEmbed")),
    node("aiWriting", lang("aiWriting")),
    node("database", lang("database")),
    node("newFileRef", lang("newFileRef")),
    node("newSubDocRef", lang("newSubDocRef")),
    ...FLASHCARD_SLASH_TYPES.map(({id, label}) => node(id, lang(label), false)),
    separator("separator_1"),
    node("heading1", lang("heading1")),
    node("heading2", lang("heading2")),
    node("heading3", lang("heading3")),
    node("heading4", lang("heading4")),
    node("heading5", lang("heading5")),
    node("heading6", lang("heading6")),
    node("list", lang("list")),
    node("orderedList", lang("ordered-list")),
    node("check", lang("check")),
    node("quote", lang("quote")),
    node("horizontalSuperBlock", lang("horizontalSuperBlock")),
    node("verticalSuperBlock", lang("verticalSuperBlock")),
    node("tabs", lang("tabs")),
    node("mindmap", lang("mindmap")),
    node("calloutNote", location(lang("callout"), literal("Note"))),
    node("calloutTip", location(lang("callout"), literal("Tip"))),
    node("calloutImportant", location(lang("callout"), literal("Important"))),
    node("calloutWarning", location(lang("callout"), literal("Warning"))),
    node("calloutCaution", location(lang("callout"), literal("Caution"))),
    node("code", lang("code")),
    node("table", lang("table")),
    node("line", lang("line")),
    node("math", lang("math")),
    node("html", literal("HTML")),
    node("databaseTableView", lang("databaseTableView")),
    node("databaseListView", lang("databaseListView")),
    node("databaseGalleryView", lang("databaseGalleryView")),
    node("databaseKanbanView", lang("databaseKanbanView")),
    node("databaseCalendarView", lang("databaseCalendarView")),
    separator("separator_2"),
    node("emoji", lang("emoji")),
    node("link", lang("link")),
    node("bold", lang("bold")),
    node("italic", lang("italic")),
    node("underline", lang("underline")),
    node("strike", lang("strike")),
    node("mark", lang("mark")),
    node("sup", lang("sup")),
    node("sub", lang("sub")),
    node("inlineCode", lang("inline-code")),
    node("kbd", lang("kbd")),
    node("tag", lang("tag")),
    node("inlineMath", lang("inline-math")),
    separator("separator_3"),
    node("insertIOSPhotos", lang("insertImage")),
    node("insertAsset", lang("insertAsset")),
    node("insertHTMLFile", lang("insertHTMLFile")),
    node("insertIframeURL", lang("insertIframeURL")),
    node("insertImgURL", lang("insertImgURL")),
    node("insertVideoURL", lang("insertVideoURL")),
    node("insertAudioURL", lang("insertAudioURL")),
    separator("separator_4"),
    node("staff", literal("ABC")),
    node("chart", literal("Chart")),
    node("flowChart", literal("FlowChart")),
    node("graph", literal("Graphviz")),
    node("mermaid", literal("Mermaid")),
    node("UML", literal("PlantUML")),
    separator("separator_5"),
    node("infoStyle", lang("infoStyle")),
    node("successStyle", lang("successStyle")),
    node("warningStyle", lang("warningStyle")),
    node("errorStyle", lang("errorStyle")),
    node("clearFontStyle", lang("clearFontStyle")),
];

const slashMenuRoot = {
    ...node("menu", lang("entrySlashMenu"), true, [...slashMenuBuiltinChildren], true),
    defaultVisible: () => typeof window === "undefined" || !window.siyuan.mobile,
    displayChildrenDirectly: true,
};

const toolbarCatalogSection: IEntryCatalogSection = {
    key: TOOLBAR_ENTRY_ROOT_PATH,
    label: location(lang("editor"), lang("entryToolbar")),
    children: [...toolbarBuiltinChildren, ...mobileToolbarContexts(toolbarBuiltinChildren)],
};

export const TOP_BAR_ROOT_PATH = "topBar";
export const STATUS_BAR_ROOT_PATH = "statusBar";
export const WINDOW_TOP_BAR_ROOT_PATH = "windowTopBar";
export const BREADCRUMB_ROOT_PATH = "editor.breadcrumb";

const breadcrumbBuiltinChildren = [
    node("undo", lang("undo")),
    node("redo", lang("redo")),
    node("outdent", lang("outdent")),
    node("indent", lang("indent")),
    node("command-panel", lang("commandPanel")),
    node("readonly", lang("lockEdit")),
    node("doc", lang("entryDocumentMenu")),
    node("more", lang("more")),
];

const breadcrumbCatalogSection: IEntryCatalogSection = {
    key: BREADCRUMB_ROOT_PATH,
    label: location(lang("editor"), lang("breadcrumb")),
    children: breadcrumbBuiltinChildren,
};

const statusBarCatalogSection: IEntryCatalogSection = {
    key: STATUS_BAR_ROOT_PATH,
    label: lang("entryStatusBar"),
    children: [
        node("barDock", lang("toggleDock")),
        node("message", lang("entryStatusMessage")),
        fixed("spacer", lang("entryStatusSpacer")),
        node("backgroundTask", lang("entryStatusTask")),
        node("counter", lang("entryDocumentStatistics")),
        node("statusHelp", lang("help")),
    ],
};

const topBarBuiltinChildren = [
    node("barSync", lang("syncNow")),
    node("barDailyNote", lang("dailyNote"), true, undefined, undefined, {
        defaultVisible: () => typeof window === "undefined" || !window.siyuan.mobile,
        simpleDefaultVisible: true,
        customDefaultVisible: false,
    }),
    node("barRiffCard", lang("riffCard"), true, undefined, undefined, {
        defaultVisible: () => typeof window === "undefined" || !window.siyuan.mobile,
        simpleDefaultVisible: true,
        customDefaultVisible: false,
    }),
    node("barBack", lang("goBack")),
    node("barForward", lang("goForward")),
    fixed("drag", lang("entryTopBarDrag")),
    node("toolbarVIP", lang("accountDisplayVIP")),
    node("toolbarTitle", lang("accountDisplayTitle")),
    node("barPlugins", lang("plugin")),
    node("barCommand", lang("commandPanel")),
    node("barSearch", lang("globalSearch")),
    node("barZoom", lang("zoom")),
    node("barMode", lang("appearanceMode")),
    // 仅在平板原生应用中显示，保留目录标识以兼容已有可见性和排序配置。
    node("barExit", lang("safeQuit")),
];

const topBarCatalogSection: IEntryCatalogSection = {
    key: TOP_BAR_ROOT_PATH,
    label: lang("entryTopBar"),
    children: topBarBuiltinChildren,
};

const dockBuiltinChildren = [
    node("file", lang("fileTree")),
    node("outline", lang("outline")),
    node("bookmark", lang("bookmark")),
    node("tag", lang("tag")),
    node("backlink", lang("backlinks")),
    node("preRef", lang("preBlockRef")),
    node("agentChat", lang("ai")),
    node("inbox", lang("inbox"), false),
    node("graph", lang("graphView"), false),
    node("globalGraph", lang("globalGraph"), false),
];

const dockBuiltinPositions = new Map<string, TPluginDockPosition>([
    ["file", "LeftTop"],
    ["outline", "LeftTop"],
    ["bookmark", "LeftBottom"],
    ["tag", "LeftBottom"],
    ["backlink", "RightBottom"],
    ["preRef", "RightBottom"],
    ["agentChat", "RightTop"],
    ["inbox", "LeftTop"],
    ["graph", "RightTop"],
    ["globalGraph", "RightTop"],
]);

const dockRuntimeTypeKeys = new Map<string, string>();
const dockEntryPositions = new Map(dockBuiltinPositions);

export const getDockEntryKey = (element: Element) => {
    const entryID = element.getAttribute("data-entry-id");
    if (entryID) {
        return entryID;
    }
    const type = element.getAttribute("data-type");
    return type ? dockRuntimeTypeKeys.get(type) || type : undefined;
};

export const getDockEntryPosition = (key: string) => dockEntryPositions.get(key);

const dockCatalogSection: IEntryCatalogSection = {
    key: "dock",
    label: lang("entryDock"),
    sortable: false,
    children: dockBuiltinChildren,
};

export const entryCatalog: IEntryCatalogSection[] = [
    topBarCatalogSection,
    {
        key: WINDOW_TOP_BAR_ROOT_PATH,
        label: lang("entryWindowTopBar"),
        children: [
            node("windowWorkspace", lang("layout")),
            node("pinWindow", lang("pinWindow")),
        ],
    },
    statusBarCatalogSection,
    dockCatalogSection,
    {
        key: "mainMenu",
        label: lang("mainMenu"),
        sortable: false,
        children: [node("riffCard", lang("riffCard"), true, [
            node("spaceRepetition", lang("flashcardReviewPreferredDeck")),
            node("flashcardReviewAll", lang("flashcardReviewAll")),
            node("resumeReview", lang("flashcardResumePreviousReview")),
            node("chooseDeck", lang("flashcardChooseDeck")),
            node("manage", lang("flashcardManageCards")),
            node("reviewSets", lang("flashcardManageDecks")),
            node("manageTags", lang("flashcardManageTags")),
            node("presets", lang("flashcardPreset")),
            node("statistics", lang("flashcardStatistics")),
            node("anki", lang("flashcardImportAnki")),
        ])],
    },
    {
        key: "docTree.panel",
        label: location(lang("entryDocPanel"), lang("more")),
        children: [
            node("newNotebook", lang("newNotebook")),
            node("newEncryptedNotebook", lang("newEncryptedNotebook")),
            node("importNotebook", lang("importNotebook")),
            node("rebuildDataIndex", lang("rebuildDataIndex")),
            node("sort", lang("sort"), true, sortChildren()),
            node("publishAccess", lang("publishAccess")),
        ],
    },
    {
        key: "docTree.notebook",
        label: location(lang("entryDocPanel"), lang("agentCatNotebook"), lang("more")),
        children: [
            node("openDocument", lang("openDocument")),
            node("rename", lang("rename")),
            node("config", lang("config")),
            node("pinDoc", lang("pinDoc")),
            node("unpinDoc", lang("unpinDoc")),
            node("sort", lang("sort"), true, sortChildren("sortByFiletree")),
            node("riffCard", lang("riffCard"), false, [
                node("spaceRepetition", lang("flashcardReviewNotebook")),
                node("flashcardSessionMode", lang("flashcardCustomReview"), false),
                node("manage", lang("flashcardManageNotebook")),
                node("statistics", lang("flashcardStatistics"), false),
                node("flashcardScopeSettings", lang("flashcardNotebookSettings"), false),
            ]),
            node("search", lang("search")),
            node("replace", lang("replace")),
            node("cleanUnusedAssets", lang("cleanUnusedAssets")),
            separator("separator_1"),
            node("close", lang("close")),
            node("delete", lang("delete")),
            separator("separator_2"),
            node("showInFolder", lang("showInFolder")),
            node("import", lang("import"), true, importChildren()),
            node("export", lang("export"), true, [
                node("exportSiYuanZip", literal("SiYuan .sy.zip")),
                node("exportMarkdown", literal("Markdown .zip")),
            ]),
        ],
    },
    {
        key: "docTree.notebooks",
        label: location(lang("entryDocPanel"), lang("agentCatNotebook"), lang("multiSelect"), lang("more")),
        children: [
            node("sort", lang("sort"), true, sortChildren("sortByFiletree")),
            node("search", lang("search")),
            node("replace", lang("replace")),
            separator("separator_1"),
            node("close", lang("close")),
            node("delete", lang("delete")),
            separator("separator_2"),
            node("export", lang("export"), true, [
                node("exportSiYuanZip", literal("SiYuan .sy.zip")),
                node("exportMarkdown", literal("Markdown .zip")),
            ]),
        ],
    },
    {
        key: "docTree.document",
        label: location(lang("entryDocPanel"), lang("doc"), lang("more")),
        children: docTreeDocument(),
    },
    {
        key: "docTree.multi",
        label: location(lang("entryDocPanel"), lang("agentCatDoc"), lang("multiSelect"), lang("more")),
        children: docTreeMultiple(),
    },
    {
        key: "tab",
        label: lang("entryTabMenu"),
        children: [
            node("close", lang("close")),
            node("closeOthers", lang("closeOthers")),
            node("closeAll", lang("closeAll")),
            node("closeUnmodified", lang("closeUnmodified")),
            node("closeLeft", lang("closeLeft")),
            node("closeRight", lang("closeRight")),
            separator("separator_1"),
            node("split", lang("split"), true, [
                node("splitLR", lang("splitLR")),
                node("splitMoveR", lang("splitMoveR")),
                node("splitTB", lang("splitTB")),
                node("splitMoveB", lang("splitMoveB")),
                node("unsplit", lang("unsplit")),
                node("unsplitAll", lang("unsplitAll")),
            ]),
            node("copy", lang("copy"), true, copyChildren()),
            node("pin", lang("pin")),
            node("unpin", lang("unpin")),
            node("tabToWindow", lang("tabToWindow")),
            node("tabToMainWindow", lang("tabToMainWindow")),
        ],
    },
    {
        key: "document.title",
        label: location(lang("editor"), lang("entryDocumentMenu")),
        children: [
            node("copy", lang("copy"), true, [...copyChildren(), node("copyMarkdown", lang("copyMarkdown")),
                node("copyAsPNG", lang("copyAsPNG")), node("copyDoc", lang("copyDoc"), false)]),
            node("move", lang("move")),
            node("addToDatabase", lang("addToDatabase"), false),
            node("delete", lang("delete")),
            separator("separator_1"),
            node("outline", lang("outline")),
            node("backlinks", lang("backlinks")),
            node("graphView", lang("graphView")),
            separator("separator_2"),
            node("attr", lang("attr")),
            node("wechatReminder", lang("wechatReminder"), false),
            node("riffCard", lang("riffCard"), false, [
                node("spaceRepetition", lang("flashcardReviewDocument"), false),
                node("manage", lang("flashcardManageDocument"), false),
                ...flashcardDocumentScopeEntries(),
                flashcardCreationEntry(false),
                node("removeCard", lang("removeCard"), false),
            ]),
            node("search", lang("search")),
            node("transferBlockRef", lang("transferBlockRef")),
            separator("separator_3"),
            node("openBy", lang("openBy")),
            node("openByNewWindow", lang("openByNewWindow")),
            node("showInFolder", lang("showInFolder")),
            node("fileHistory", lang("dataHistory")),
            node("export", lang("export"), true, exportChildren()),
            separator("separator_4"),
            node("updateAndCreatedAt", () => `${window.siyuan.languages.modifiedAt} / ${window.siyuan.languages.createdAt}`),
        ],
    },
    {
        key: "document.more",
        label: location(lang("editor"), lang("entryDocumentMoreMenu")),
        children: [
            node("insertImage", lang("insertImage")),
            node("insertAsset", lang("insertAsset")),
            node("insertHTMLFile", lang("insertHTMLFile")),
            node("startRecord", lang("startRecord"), false),
            node("endRecord", lang("endRecord"), false),
            node("netImg2LocalAsset", lang("netImg2LocalAsset")),
            node("netAssets2LocalAssets", lang("netAssets2LocalAssets"), false),
            node("uploadAssets2CDN", lang("uploadAssets2CDN"), false),
            node("share2Liandi", lang("share2Liandi"), false),
            node("loadAllContent", lang("loadAllContent")),
            node("keepLazyLoad", lang("keepLazyLoad")),
            separator("separator_1"),
            node("refresh", lang("refresh")),
            node("optimizeTypography", lang("optimizeTypography")),
            node("fullscreen", lang("fullscreen")),
            node("editMode", lang("editMode")),
            node("editReadonly", lang("editReadonly"), false, [
                node("enable", lang("enable"), false),
                node("disable", lang("disable"), false),
            ]),
            node("docOpenPosition", lang("docOpenPosition"), true, [
                node("default", lang("default")),
                node("restore", lang("restoreDocPosition")),
                node("start", lang("docOpenAtStart")),
            ]),
            node("fullWidth", lang("fullWidth"), false, [
                node("enable", lang("enable"), false),
                node("disable", lang("disable"), false),
                node("default", lang("default"), false),
            ]),
            node("headingNumber", lang("headingNumber"), true, [
                node("enable", lang("enable")),
                node("disable", lang("disable")),
                node("default", lang("default")),
            ]),
            separator("separator_2"),
            node("docInfo", lang("entryDocumentStatistics"), false),
        ],
    },
    toolbarCatalogSection,
    breadcrumbCatalogSection,
    {
        key: "editor.ref",
        label: location(lang("editor"), lang("ref")),
        sortable: false,
        children: [
            node("newFile", lang("newFile"), true, undefined, false),
            node("newSubDoc", lang("newSubDoc"), true, undefined, false),
            node("newFileAtPath", lang("newFileAtPath"), true, undefined, false),
            node("preBlockRef", lang("preBlockRef"), true, undefined, false),
        ],
    },
    {
        key: "editor.blockEmbed",
        label: location(lang("editor"), lang("blockEmbed")),
        sortable: false,
        children: [node("toolbar", lang("entryToolbar"), true, undefined, false)],
    },
    {
        key: "editor.image",
        label: location(lang("editor"), lang("image")),
        sortable: false,
        children: [
            node("ocrText", lang("ocrResult"), false, undefined, false),
            node("copyAsPNG", lang("copyAsPNG"), false, undefined, false),
            node("flashcardImageOcclusion", lang("flashcardImageOcclusion"), false, undefined, false),
        ],
    },
    {
        key: "editor.slash",
        label: location(lang("editor"), lang("entrySlashMenu")),
        sortable: false,
        children: [slashMenuRoot],
    },
    {
        key: "gutter.single",
        label: location(lang("editor"), lang("entryGutterMenu"), lang("entrySingleBlock")),
        children: gutterSingle(),
    },
    {
        key: "gutter.multi",
        label: location(lang("editor"), lang("entryGutterMenu"), lang("entryMultipleBlocks")),
        children: gutterMultiple(),
    },
    {
        key: "inline.text",
        label: location(lang("editor"), lang("entryInlineMenu"), lang("text")),
        children: [
            node("copy", lang("copy")),
            node("copyRichText", lang("copyRichText")),
            node("copyPlainText", lang("copyPlainText")),
            node("agentQuote", lang("agentQuote")),
            node("cut", lang("cut")),
            node("delete", lang("delete")),
            separator("separator_paste"),
            node("paste", lang("paste")),
            node("pasteAndKeepSourceFormat", lang("pasteAndKeepSourceFormat")),
            node("pasteAsPlainText", lang("pasteAsPlainText")),
            node("pasteEscaped", lang("pasteEscaped"), false),
            node("selectAll", lang("selectAll")),
            separator("separator_1"),
            node("insertTableHeaderRow", lang("insertTableHeaderRow")),
            node("insertRowAbove", lang("insertRowAbove")),
            node("insertRowBelow", lang("insertRowBelow")),
            node("insertColumnLeft", lang("insertColumnLeft")),
            node("insertColumnRight", lang("insertColumnRight")),
            separator("separator_2"),
            node("deleteRow", lang("delete-row")),
            node("deleteColumn", lang("delete-column")),
            separator("separator_3"),
            node("more", lang("more"), true, [
                node("cancelMerged", lang("cancelMerged")),
                node("useDefaultWidth", lang("useDefaultWidth")),
                node("tableFitWidth", lang("tableFitWidth")),
                gutterHeight("tableHeight"),
                node("pinTableHead", lang("pinTableHead")),
                node("unpinTableHead", lang("unpinTableHead")),
                node("pinTableHeaderColumn", lang("pinTableHeaderColumn")),
                node("unpinTableHeaderColumn", lang("unpinTableHeaderColumn")),
                node("tableHeaderRow", lang("tableHeaderRow")),
                node("tableHeaderColumn", lang("tableHeaderColumn")),
                node("title", lang("title")),
                separator("separator_1"),
                node("alignLeft", lang("alignLeft")),
                node("alignCenter", lang("alignCenter")),
                node("alignRight", lang("alignRight")),
                node("useDefaultAlign", lang("useDefaultAlign")),
                separator("separator_2"),
                node("moveToUp", lang("moveToUp")),
                node("moveToDown", lang("moveToDown")),
                node("moveToLeft", lang("moveToLeft")),
                node("moveToRight", lang("moveToRight")),
            ]),
        ],
    },
    {
        key: "inline.image",
        label: location(lang("editor"), lang("entryInlineMenu"), lang("image")),
        children: [
            node("imageUrlAndTitleAndTooltipText", () => `${window.siyuan.languages.imageURL} / ${window.siyuan.languages.title} / ${window.siyuan.languages.tooltipText}`),
            separator("separator_1"),
            node("copy", lang("copy")),
            node("copyImageURL", () => `${window.siyuan.languages.copy} ${window.siyuan.languages.imageURL}`),
            node("cut", lang("cut")),
            node("delete", lang("delete")),
            separator("separator_2"),
            node("rename", lang("rename")),
            // OCR 子菜单的入口、默认顺序与清空操作共用声明。
            declaredMenuCatalog(IMAGE_OCR_MENU),
            node("alignCenter", lang("alignCenter")),
            node("alignLeft", lang("alignLeft")),
            node("width", lang("width"), true, [
                node("widthInput", lang("entryPixelWidth")),
                node("width_25%", literal("25%")),
                node("width_33%", literal("33%")),
                node("width_50%", literal("50%")),
                node("width_67%", literal("67%")),
                node("width_75%", literal("75%")),
                node("width_100%", literal("100%")),
                separator("separator_1"),
                node("widthDrag", lang("entryPercentageWidth")),
                separator("separator_2"),
                node("default", lang("default")),
            ]),
            node("height", lang("height"), true, [
                node("heightInput", lang("entryPixelHeight")),
                node("width_25%", literal("25%")),
                node("width_33%", literal("33%")),
                node("width_50%", literal("50%")),
                node("width_67%", literal("67%")),
                node("width_75%", literal("75%")),
                node("width_100%", literal("100%")),
                separator("separator_1"),
                node("heightDrag", lang("entryPercentageHeight")),
                separator("separator_2"),
                node("default", lang("default")),
            ]),
            separator("separator_3"),
            node("openBy", lang("openBy")),
            node("export", lang("export")),
            node("shareAsset", lang("shareAsset")),
            node("saveToGallery", lang("saveToGallery")),
            node("copyFile", lang("copyFile"), false),
            node("flashcardImageOcclusion", lang("flashcardImageOcclusion"), false),
            node("copyAsPNG", lang("copyAsPNG"), false),
        ],
    },
    {
        key: "inline.ref",
        label: location(lang("editor"), lang("entryInlineMenu"), lang("ref")),
        children: [
            node("anchor", lang("anchor")),
            separator("separator_1"),
            node("openBy", lang("openBy")),
            node("refTab", lang("refTab")),
            node("insertRight", lang("insertRight")),
            node("insertBottom", lang("insertBottom")),
            node("openByNewWindow", lang("openByNewWindow")),
            separator("separator_2"),
            node("backlinks", lang("backlinks")),
            node("graphView", lang("graphView"), false),
            separator("separator_3"),
            node("turnToDynamic", lang("turnToDynamic")),
            node("turnToStatic", lang("turnToStatic")),
            node("turnInto", lang("turnInto"), true, [
                node("text", lang("text")),
                node("*", literal("*")),
                node("text*", () => `${window.siyuan.languages.text} *`),
                node("link", lang("hyperlink")),
                node("blockEmbed", lang("blockEmbed")),
                node("defBlock", lang("defBlock"), false, [
                    node("originalToRef", lang("originalToRef")),
                    node("originalToEmbed", lang("originalToEmbed")),
                ]),
                node("defBlockChildren", lang("defBlockChildren"), false, [
                    node("originalToRef", lang("originalToRef")),
                    node("originalToEmbed", lang("originalToEmbed")),
                ]),
                node("tagReference", lang("tagReference")),
            ]),
            node("copy", lang("copy")),
            node("cut", lang("cut")),
            node("remove", lang("remove")),
        ],
    },
    {
        key: "inline.link",
        label: location(lang("editor"), lang("entryInlineMenu"), lang("hyperlink")),
        children: [
            node("linkAndAnchorAndTitle", () => `${window.siyuan.languages.hyperlink} / ${window.siyuan.languages.text} / ${window.siyuan.languages.title}`),
            separator("separator_1"),
            node("copy", lang("copy")),
            node("copyAHref", lang("copyAHref")),
            node("cut", lang("cut")),
            node("remove", lang("remove")),
            node("rename", lang("rename")),
            node("embedHTMLFileBelow", lang("embedHTMLFileBelow")),
            node("turnIntoRef", lang("ref")),
            node("turnIntoText", lang("text")),
            separator("separator_2"),
            node("openBy", lang("openBy"), true, [
                node("openMarkdownEditor", lang("openMarkdownEditor")),
            ]),
            node("export", lang("export")),
            node("shareAsset", lang("shareAsset")),
            node("copyFile", lang("copyFile")),
        ],
    },
    {
        key: "inline.fileAnnotation",
        label: location(lang("editor"), lang("entryInlineMenu"), lang("export5")),
        children: [
            node("idAndAnchor", () => `ID / ${window.siyuan.languages.anchor}`),
            separator("separator_turnInto"),
            node("turnInto", lang("turnInto"), true, [
                node("text", lang("text")),
                node("text*", () => `${window.siyuan.languages.text} *`),
            ]),
            node("remove", lang("remove")),
        ],
    },
    {
        key: "inline.tag",
        label: location(lang("editor"), lang("entryInlineMenu"), lang("tag")),
        children: [
            node("tag", lang("tag")),
            separator("separator_1"),
            node("search", lang("globalSearch")),
            node("backlinks", lang("backlinks")),
            node("ref", lang("ref")),
            node("preBlockRef", lang("preBlockRef")),
            node("rename", lang("rename")),
            separator("separator_2"),
            node("convertToRegularTag", lang("convertToRegularTag")),
            node("turnIntoText", lang("text")),
            node("copy", lang("copy")),
            node("cut", lang("cut")),
            node("remove", lang("remove")),
        ],
    },
    {
        key: "inline.math",
        label: location(lang("editor"), lang("entryInlineMenu"), lang("math")),
        children: [node("copy", lang("copy")), node("cut", lang("cut")), node("remove", lang("remove"))],
    },
];

const entryMap = new Map<string, IEntryCatalogNode>();
const parentMap = new Map<string, string>();
const sectionMap = new Map<string, IEntryCatalogSection>();
const childrenMap = new Map<string, IEntryCatalogNode[]>();

const indexNodes = (prefix: string, nodes: IEntryCatalogNode[]) => {
    childrenMap.set(prefix, nodes);
    nodes.forEach((item) => {
        const path = `${prefix}.${item.key}`;
        entryMap.set(path, item);
        parentMap.set(path, prefix);
        if (item.children) {
            indexNodes(path, item.children);
        }
    });
};

const rebuildCatalogIndexes = () => {
    entryMap.clear();
    parentMap.clear();
    sectionMap.clear();
    childrenMap.clear();
    entryCatalog.forEach((section) => {
        sectionMap.set(section.key, section);
        indexNodes(section.key, section.children);
    });
};

rebuildCatalogIndexes();

export const getEntryCatalogNode = (path: string) => entryMap.get(path);
export const getEntryParentPath = (path: string) => parentMap.get(path);
export const isEntryCatalogNodeConfigurable = (item: IEntryCatalogNode) => item.fixed !== true;
export const getEntryCatalogDefaultVisibility = (path: string) =>
    getEntryCatalogNode(path)?.defaultVisible?.() ?? true;
export const getEntryCatalogCustomDefaultVisibility = (path: string) =>
    getEntryCatalogNode(path)?.customDefaultVisible ?? getEntryCatalogDefaultVisibility(path);
export const getEntryPaths = () => Array.from(entryMap.entries())
    .filter(([, item]) => isEntryCatalogNodeConfigurable(item))
    .map(([path]) => path);
export const getEntryCatalogSection = (key: string) => sectionMap.get(key);
export const getEntryCatalogChildren = (path: string) => childrenMap.get(path);

let breadcrumbCatalogSignature = "[]";

export const refreshBreadcrumbCatalog = (entries: IBreadcrumbButtonCatalogEntry[]) => {
    const signature = JSON.stringify(entries);
    if (signature === breadcrumbCatalogSignature) return;
    const seen = new Set<string>();
    breadcrumbCatalogSection.children = [
        ...entries.filter(entry => {
            if (!entry.key.startsWith("plugin:") || seen.has(entry.key)) return false;
            seen.add(entry.key);
            return true;
        }).map(entry => node(entry.key, literal(entry.label))),
        ...breadcrumbBuiltinChildren,
    ];
    breadcrumbCatalogSignature = signature;
    rebuildCatalogIndexes();
};
export const isEntryOrderSortable = (parentPath: string) => {
    const section = getEntryCatalogSection(parentPath);
    if (section) {
        return section.sortable !== false;
    }
    const entry = getEntryCatalogNode(parentPath);
    return Boolean(entry && entry.sortable !== false);
};
export const getEntryOrderParents = () => Array.from(childrenMap.keys())
    .filter(isEntryOrderSortable);
export const getEntryCatalogPathChain = (sectionKey: string, path: string) => {
    const chain: string[] = [];
    let current: string | undefined = path;
    while (current && current !== sectionKey) {
        if (!getEntryCatalogNode(current)) {
            return [];
        }
        chain.unshift(current);
        current = getEntryParentPath(current);
    }
    return current === sectionKey ? chain : [];
};

export interface ITopBarCatalogPlugin {
    name: string;
    displayName?: string;
    topBarIcons: Element[];
}

let topBarCatalogSignature = "[]";

export const refreshTopBarCatalog = (plugins: ITopBarCatalogPlugin[]) => {
    const signature = JSON.stringify(plugins.map((plugin) => ({
        name: plugin.name,
        displayName: plugin.displayName,
        items: plugin.topBarIcons.map((item) => ({
            id: item.getAttribute("data-id"),
            elementID: item.getAttribute("id"),
            entryKey: item.getAttribute("data-topbar-entry"),
            location: item.getAttribute("data-location"),
            title: item.getAttribute("aria-label"),
        })),
    })));
    if (signature === topBarCatalogSignature) {
        return;
    }
    const leftPluginNodes: IEntryCatalogNode[] = [];
    const rightPluginNodes: IEntryCatalogNode[] = [];
    const pluginKeys = new Set<string>();
    plugins.forEach((plugin) => {
        plugin.topBarIcons.forEach((item, index) => {
            const id = item.getAttribute("data-id");
            const elementKey = item.getAttribute("data-topbar-entry");
            const key = isPluginTopBarEntryKey(elementKey)
                ? elementKey
                : id === null
                    ? getLegacyPluginTopBarEntryKey(plugin.name, index)
                    : getPluginTopBarEntryKey(plugin.name, id);
            if (pluginKeys.has(key)) {
                return;
            }
            pluginKeys.add(key);
            const pluginName = plugin.displayName?.trim() || plugin.name;
            const title = item.getAttribute("aria-label")?.trim() || id || item.getAttribute("id") || key;
            const pluginNode = node(key, literal(`${pluginName} - ${title}`), true, undefined, undefined, {
                defaultVisible: () => {
                    const elementID = item.getAttribute("id");
                    const unpinned = window.siyuan.storage?.["local-plugintopunpin"] as string[] | undefined;
                    return !elementID || !unpinned?.includes(elementID);
                },
            });
            if (item.getAttribute("data-location") === "left") {
                leftPluginNodes.push(pluginNode);
            } else {
                rightPluginNodes.push(pluginNode);
            }
        });
    });
    const dragIndex = topBarBuiltinChildren.findIndex((item) => item.key === "drag");
    const pluginMenuIndex = topBarBuiltinChildren.findIndex((item) => item.key === "barPlugins");
    topBarCatalogSection.children = [
        ...topBarBuiltinChildren.slice(0, dragIndex),
        ...leftPluginNodes,
        topBarBuiltinChildren[dragIndex],
        ...topBarBuiltinChildren.slice(dragIndex + 1, pluginMenuIndex),
        ...rightPluginNodes,
        ...topBarBuiltinChildren.slice(pluginMenuIndex),
    ];
    topBarCatalogSignature = signature;
    rebuildCatalogIndexes();
};

interface IDockCatalogPlugin {
    name: string;
    displayName?: string;
    docks: Record<string, {
        id: string;
        config: Pick<IPluginDockTab, "title" | "position" | "index">;
    }>;
}

let dockCatalogSignature = "[]";

export const refreshDockCatalog = (plugins: IDockCatalogPlugin[]) => {
    const signature = JSON.stringify(plugins.map((plugin) => ({
        name: plugin.name,
        displayName: plugin.displayName,
        docks: Object.entries(plugin.docks).map(([type, dock]) => ({
            type,
            id: dock.id,
            title: dock.config.title,
            position: dock.config.position,
            index: dock.config.index,
        })),
    })));
    if (signature === dockCatalogSignature) {
        return;
    }
    const pluginNodes: IEntryCatalogNode[] = [];
    const pluginKeys = new Set<string>();
    const runtimeTypeKeys = new Map<string, string>();
    const entryPositions = new Map(dockBuiltinPositions);
    plugins.forEach((plugin) => {
        Object.entries(plugin.docks).forEach(([type, dock]) => {
            const key = getPluginDockEntryKey(plugin.name, dock.id);
            runtimeTypeKeys.set(type, key);
            if (pluginKeys.has(key)) {
                return;
            }
            pluginKeys.add(key);
            entryPositions.set(key, dock.config.position);
            const pluginName = plugin.displayName?.trim() || plugin.name;
            pluginNodes.push(node(key, literal(`${pluginName} - ${dock.config.title}`)));
        });
    });
    dockCatalogSection.children = [...dockBuiltinChildren, ...pluginNodes];
    dockRuntimeTypeKeys.clear();
    runtimeTypeKeys.forEach((key, type) => dockRuntimeTypeKeys.set(type, key));
    dockEntryPositions.clear();
    entryPositions.forEach((position, key) => dockEntryPositions.set(key, position));
    dockCatalogSignature = signature;
    rebuildCatalogIndexes();
};

function normalizeToolbarCatalogSeparators(nodes: IEntryCatalogNode[]) {
    const result: IEntryCatalogNode[] = [];
    nodes.forEach((item) => {
        if (item.type === "separator" && (result.length === 0 || result[result.length - 1].type === "separator")) {
            return;
        }
        result.push(item);
    });
    if (result[result.length - 1]?.type === "separator") {
        result.pop();
    }
    return result;
}

const toolbarCatalogNodeSignature = (item: IEntryCatalogNode, pluginLabels: Map<string, string>) => [
    item.key,
    item.type,
    pluginLabels.get(item.key) || "",
];

let toolbarCatalogSignature = JSON.stringify(toolbarBuiltinChildren.map((item) =>
    toolbarCatalogNodeSignature(item, new Map())));

export const refreshToolbarCatalogEntries = (items: IToolbarCatalogEntry[]) => {
    const nodes = new Map(toolbarBuiltinNodeMap);
    const pluginLabels = new Map<string, string>();
    const actualOrder: string[] = [];
    items.forEach((item) => {
        const key = item.key;
        if (!key || actualOrder.includes(key)) {
            return;
        }
        actualOrder.push(key);
        if (nodes.has(key)) {
            return;
        }
        const label = item.label;
        pluginLabels.set(key, label);
        nodes.set(key, item.separator ? separator(key) : node(key, literal(label)));
    });
    const order = mergeEntryOrderPreservingUnknown(DESKTOP_TOOLBAR_ENTRIES.map((item) => item.key), actualOrder);
    const children = normalizeToolbarCatalogSeparators([
        ...toolbarBuiltinChildren.filter(item => item.key.startsWith("mobile-") && item.simple),
        ...order.flatMap((key): IEntryCatalogNode | [] => nodes.get(key) || []),
        ...toolbarBuiltinChildren.filter(item => item.key.startsWith("mobile-") && !item.simple),
    ]);
    const signature = JSON.stringify(children.map((item) => toolbarCatalogNodeSignature(item, pluginLabels)));
    if (signature === toolbarCatalogSignature) {
        return;
    }
    toolbarCatalogSection.children = [...children, ...mobileToolbarContexts(children)];
    toolbarCatalogSignature = signature;
    rebuildCatalogIndexes();
};

export const refreshToolbarCatalog = (items: Array<string | IMenuItem>) => {
    refreshToolbarCatalogEntries(items.map((item) => {
        const menuItem = typeof item === "string" ? {name: item} : item;
        return {key: getToolbarEntryId(menuItem), label: getToolbarEntryLabel(menuItem) || menuItem.tip || menuItem.name,
            separator: menuItem.name === "|"};
    }));
};

interface ISlashMenuCatalogPlugin {
    name: string;
    displayName?: string;
    protyleSlash: Array<{
        id: string;
        html: string;
        filter?: string[];
    }>;
}

const encodeSlashMenuEntryKeyPart = (value: string) => encodeURIComponent(value).replace(/\./g, "%2E");

export const getPluginSlashEntryKey = (pluginName: string, slashID: string,
                                       type: "entry" | "separator" = "entry") =>
    `${type === "separator" ? "plugin-separator" : "plugin"}:${encodeSlashMenuEntryKeyPart(pluginName)}:${encodeSlashMenuEntryKeyPart(slashID)}`;

export const getSlashMenuEntryPath = (entryKey: string) => `${SLASH_MENU_ROOT_PATH}.${entryKey}`;

const getPluginSlashEntryText = (slash: ISlashMenuCatalogPlugin["protyleSlash"][number]) => {
    if (typeof document !== "undefined") {
        const template = document.createElement("template");
        template.innerHTML = slash.html;
        const text = template.content.querySelector(".b3-list-item__text")?.textContent?.trim();
        if (text) {
            return text;
        }
    }
    const match = slash.html.match(/<[^>]*class\s*=\s*["'][^"']*\bb3-list-item__text\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i);
    const text = match?.[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    return text || slash.filter?.[0]?.trim() || slash.id;
};

let slashMenuCatalogSignature = "[]";

const normalizeSlashMenuCatalogSeparators = (nodes: IEntryCatalogNode[]) => {
    const result: IEntryCatalogNode[] = [];
    nodes.forEach((item) => {
        if (item.type === "separator" && (result.length === 0 || result[result.length - 1].type === "separator")) {
            return;
        }
        result.push(item);
    });
    if (result[result.length - 1]?.type === "separator") {
        result.pop();
    }
    return result;
};

export const refreshSlashMenuCatalog = (plugins: ISlashMenuCatalogPlugin[]) => {
    const signature = JSON.stringify(plugins.map((plugin) => ({
        name: plugin.name,
        displayName: plugin.displayName,
        items: plugin.protyleSlash.map((slash) => ({
            id: slash.id,
            html: slash.html,
            filter: slash.filter,
        })),
    })));
    if (signature === slashMenuCatalogSignature) {
        return;
    }
    const pluginNodes: IEntryCatalogNode[] = [];
    const pluginKeys = new Set<string>();
    plugins.forEach((plugin) => {
        plugin.protyleSlash.forEach((slash) => {
            const identityKey = getPluginSlashEntryKey(plugin.name, slash.id);
            if (pluginKeys.has(identityKey)) {
                return;
            }
            pluginKeys.add(identityKey);
            if (slash.html === "separator") {
                pluginNodes.push(separator(getPluginSlashEntryKey(plugin.name, slash.id, "separator")));
            } else {
                const pluginName = plugin.displayName?.trim() || plugin.name;
                pluginNodes.push(node(identityKey, literal(`${pluginName} - ${getPluginSlashEntryText(slash)}`)));
            }
        });
    });
    slashMenuRoot.children = normalizeSlashMenuCatalogSeparators(pluginNodes.length > 0
        ? [...slashMenuBuiltinChildren, separator("separator_6"), ...pluginNodes]
        : [...slashMenuBuiltinChildren]);
    slashMenuCatalogSignature = signature;
    rebuildCatalogIndexes();
};
