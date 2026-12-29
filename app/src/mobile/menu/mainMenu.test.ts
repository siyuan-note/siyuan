import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, transpileModule} from "../../testSupport/typescript.mjs";
import {feedbackURL} from "../../util/feedback";

test("native mobile menus list workspaces before navigation and omit the standalone Markdown entry", () => {
    const compiled = transpileModule(readFileSync("src/mobile/menu/mainMenu.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS},
    }).outputText;
    const unexpectedOpen = () => assert.fail("The main menu must not launch the Markdown editor");
    for (const host of [{}, {JSAndroid: {openMarkdownEditor: unexpectedOpen}},
        {JSHarmony: {openMarkdownEditor: unexpectedOpen}},
        {webkit: {messageHandlers: {openMarkdownEditor: {postMessage: unexpectedOpen}}}}]) {
        const exports = {} as {
            renderMobileMainMenuHTML: () => string;
            getMobileMainMenuHandler: (id: string) => (app: object) => void;
        };
        const flashcards: string[] = [];
        const sheetItems: {icon: string, label: string, accelerator?: string, click: () => void}[] = [];
        const sheet = {addItem: (item: typeof sheetItems[number]) => sheetItems.push(item),
            fullscreen: (position: string) => assert.equal(position, "bottom")};
        let resumable = false;
        const actions = {
            openCard: () => flashcards.push("review"),
            openAllFlashcards: () => flashcards.push("all"),
            openFlashcardV2ReviewPicker: () => flashcards.push("choose"),
            availableFlashcardV2ReviewResume: () => resumable,
            resumePreviousFlashcardReview: () => flashcards.push("resume"),
            openFlashcardV2Management: () => flashcards.push("manage"),
            openFlashcardV2TagManager: () => flashcards.push("tags"),
            openFlashcardV2ReviewSets: () => flashcards.push("decks"),
            openFlashcardV2Presets: () => flashcards.push("presets"),
            openFlashcardV2Statistics: () => flashcards.push("statistics"),
            openFlashcardV2AnkiPreview: () => flashcards.push("anki"),
        };
        const flashcardModule = {};
        runInNewContext(transpileModule(readFileSync("src/card/flashcardMenu.ts", "utf8"), {
            compilerOptions: {module: ModuleKind.CommonJS},
        }).outputText, {exports: flashcardModule, require: () => actions});
        runInNewContext(compiled, {
            exports,
            document: {querySelector: (): null => null},
            window: {...host, siyuan: {
                languages: new Proxy({}, {get: (_target, key) => key}),
                config: {readonly: false, lang: "en_US", keymap: {general: {
                    flashcardManageCards: {custom: "⌥⇧F"}, flashcardResumePreviousReview: {custom: "⌥⇧R"},
                }}},
            }},
            require: (name: string) => name === "../../card/flashcardMenu" ? flashcardModule : ({
                toggleMenu: (options: {build: (menu: typeof sheet) => void, show: (menu: typeof sheet) => void}) => {
                    options.build(sheet);
                    options.show(sheet);
                },
                isDisabledFeature: () => false,
                isInMobileApp: () => true,
                getHostCapabilities: () => ({importExport: true}),
                feedbackURL,
                getSettingTabDefs: (): never[] => [],
                escapeAttr: (value: string) => value,
                canManageMobileWorkspaces: () => Object.keys(host).length > 0,
                closePanel: () => {},
            }),
        });
        const html = exports.renderMobileMainMenuHTML();
        assert.ok(html.includes("https://liuyun.io/article/1686530886208"));
        assert.deepEqual([...html.matchAll(/data-menu-group="([^"]+)"/g)].slice(0, 2).map(match => match[1]),
            ["workspaces", "navigation"]);
        assert.equal(html.includes('class="b3-menu__group fn__none" data-menu-group="workspaces"'), !Object.keys(host).length);
        assert.match(html, /id="menuManageWorkspaces"/);
        assert.doesNotMatch(html, /menuMarkdownEditor/);
        assert.equal(exports.getMobileMainMenuHandler("menuMarkdownEditor"), undefined);
        for (const id of ["menuTemplateManager", "menuCard", "menuCommand", "menuSafeQuit"]) {
            assert.ok(html.includes(`id="${id}"`));
            assert.equal(typeof exports.getMobileMainMenuHandler(id), "function");
        }
        assert.doesNotMatch(html, /data-menu-group="flashcards"/);
        assert.match(html, /data-menu-group="navigation"[\s\S]*?id="menuFlashcards"[\s\S]*?data-menu-group="create"/);
        exports.getMobileMainMenuHandler("menuFlashcards")({});
        assert.equal(sheetItems.length, 9);
        assert.equal(sheetItems[2].icon, "iconDeckCheck");
        assert.equal(sheetItems[4].icon, "iconDeck");
        assert.equal(sheetItems[5].label, "flashcardManageTags");
        assert.equal(sheetItems[5].icon, "iconTag");
        assert.deepEqual(sheetItems.slice(0, 2).map(item => item.label), ["flashcardReviewPreferredDeck", "flashcardReviewAll"]);
        assert.equal(sheetItems.find(item => item.label === "flashcardManageCards")?.accelerator, "⌥⇧F");
        sheetItems.forEach(item => item.click());
        assert.deepEqual(flashcards.splice(0), ["review", "all", "choose", "manage", "decks", "tags", "presets", "statistics", "anki"]);
        resumable = true;
        sheetItems.length = 0;
        exports.getMobileMainMenuHandler("menuFlashcards")({});
        const resume = sheetItems.find(item => item.label === "flashcardResumePreviousReview");
        assert.equal(resume?.accelerator, "⌥⇧R");
        resume.click();
        assert.deepEqual(flashcards.splice(0), ["resume"]);
        assert.match(html, /id="menuCard"[^>]*><svg[^>]*><use xlink:href="#iconPlayOutline"/);
        assert.match(html, /id="menuFlashcards-chooseDeck"[^>]*><svg[^>]*><use xlink:href="#iconDeckCheck"/);
        assert.match(html, /id="menuFlashcards-reviewSets"[^>]*><svg[^>]*><use xlink:href="#iconDeck"/);
        assert.match(html, /id="menuFlashcards-statistics"[^>]*><svg[^>]*><use xlink:href="#iconChartColumnIncreasing"/);
        for (const id of ["menuCard", "menuFlashcards-flashcardReviewAll", "menuFlashcards-chooseDeck", "menuFlashcards-manage", "menuFlashcards-reviewSets",
            "menuFlashcards-manageTags", "menuFlashcards-presets", "menuFlashcards-statistics", "menuFlashcards-anki"]) {
            assert.ok(html.includes(`id="${id}" class="b3-menu__item config-search-hidden" data-menu-search-only="true"`));
            exports.getMobileMainMenuHandler(id)({});
        }
        assert.deepEqual(flashcards, ["review", "all", "choose", "manage", "decks", "tags", "presets", "statistics", "anki"]);
    }
});
