import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {buildFlashcardV2OcclusionPlan, type IFlashcardV2RenderModel} from "./flashcardV2Render";

test("block and inline cloze cards reveal exactly the marks selected by their variant", () => {
    for (const sourceType of ["block", "cloze"]) {
        for (const ids of [["a"], ["a", "b"]]) {
            const model: IFlashcardV2RenderModel = {source: {sourceType}, card: {id: "card", variantKey: "test",
                variantData: {mode: "reviewMarks", occlusionIDs: ids}}, references: [], template: {}};
            assert.deepEqual(buildFlashcardV2OcclusionPlan(model), {steps: [ids], persistent: []});
        }
    }
});

test("mark review previews its counts and guards confirmation against stale and read-only owners", async () => {
    const src = readFileSync("src/card/flashcardV2.ts", "utf8");
    const snippet = src.slice(src.indexOf("const getMarkReviewMode ="), src.indexOf("const advancedSourceTypes ="));
    const config = {readonly: false};
    const languages = {flashcardMarkReviewImpact: "Keep ${kept}, create ${created}, retire ${retired}", flashcardMarkReviewUnavailable: "Unavailable"};
    let dialog: {text: string, confirm: () => Promise<void>};
    let refreshed = 0;
    let available = true;
    let current = true;
    let notice = "";
    const sent: Array<{confirmation?: string, mode: string, updatedAt: number}> = [];
    const menu = runInNewContext(transpileModule(snippet + "\nmarkReviewMenu;", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText, {
        window: {siyuan: {config, languages}}, escapeHtml: (s: string) => s, showMessage: (s: string) => { notice = s; },
        isFlashcardV2Object: (value: unknown) => !!value && typeof value === "object",
        confirmDialog: (d: typeof dialog) => { dialog = d; },
        fetchFlashcardV2Data: async (_: string, request: typeof sent[number]) => {
            sent.push(request);
            return request.confirmation ? {applied: true} : {kept: 1, created: 2, retired: 3, confirmation: available ? "token" : undefined};
        },
    })("source", "block", () => current, () => refreshed++);
    await menu.submenu[1].click();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].mode, "individual");
    assert.equal(dialog.text, "Keep 1, create 2, retire 3");
    current = false;
    await dialog.confirm();
    assert.equal(sent.length, 1);
    current = true;
    config.readonly = true;
    await dialog.confirm();
    assert.equal(sent.length, 1);
    config.readonly = false;
    await dialog.confirm();
    assert.equal(sent[1].confirmation, "token");
    assert.equal(sent[0].updatedAt, sent[1].updatedAt);
    assert.equal(refreshed, 1);
    available = false;
    await menu.submenu[0].click();
    assert.equal(sent[2].mode, "together");
    assert.equal(notice, "Unavailable");
});

test("quick sources remain editable in Advanced with their existing ID, including legacy configuration", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const snippet = source.slice(source.indexOf("const loadFlashcardV2AdvancedCandidate ="),
        source.indexOf("const openFlashcardV2ExistingQuickSource ="));
    const model = {
        schema: {builtinType: "block-flashcard"},
        source: {sourceType: "block", generationConfig: ["legacy"]},
        card: {variantData: {reviewMode: "individual"}},
        template: {generationRule: {mode: "static"}},
        references: [{entityType: "block", entityID: "existing-block", role: "content", sort: 0}],
    };
    const load = runInNewContext(transpileModule(snippet + "\nloadFlashcardV2AdvancedCandidate;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        fetchFlashcardV2Data: (url: string) => Promise.resolve(url.endsWith("getRenderModel") ? model :
            {found: true, revision: {revisionID: "original-revision", updatedAt: 42}}),
        isFlashcardV2AdvancedGenerationConfig: () => false,
        getMarkReviewMode: (data: {reviewMode: string}) => data.reviewMode,
    });
    const card = {card: {id: "existing-card", sourceID: "existing-source"}};
    const candidate = await load(card);
    assert.equal(candidate.edit.sourceID, "existing-source");
    assert.equal(candidate.edit.expectedRevisionID, "original-revision");
    assert.equal(candidate.edit.references[0].entityID, "existing-block");
    assert.equal(candidate.edit.quickMarkReview, "individual");
    model.schema.builtinType = "plugin";
    assert.equal(await load(card), undefined);
});

test("Advanced displays the actual default and limits explicit mark review to supported source blocks", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const snippet = source.slice(source.indexOf("const quickSourceReviewOptions ="),
        source.indexOf("const openFlashcardV2QuickSourceEditor ="));
    const options = runInNewContext(transpileModule(snippet + "\nquickSourceReviewOptions;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText);
    const cases = [
        ["NodeParagraph", false, undefined, true, false, undefined, true],
        ["NodeParagraph", true, undefined, true, true, "together", false],
        ["NodeParagraph", true, undefined, false, true, undefined, true],
        ["NodeParagraph", true, "individual", true, true, "individual", false],
        ["NodeHeading", true, undefined, true, true, undefined, false],
        ["NodeList", true, undefined, true, false, undefined, false],
    ];
    for (const [type, marked, stored, markEnabled, editableMarks, currentMode, readsOriginal] of cases) {
        assert.deepEqual({...options({getAttribute: () => type, querySelector: () => marked ? {} : null}, stored, markEnabled)},
            {editableMarks, currentMode, readsOriginal});
    }
    assert.deepEqual({...options(null, undefined, true)}, {editableMarks: false, currentMode: undefined, readsOriginal: false});
});
