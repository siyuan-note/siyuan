import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "typescript";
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
    const snippet = src.slice(src.indexOf("const markReviewMenu ="), src.indexOf("const advancedSourceTypes ="));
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
