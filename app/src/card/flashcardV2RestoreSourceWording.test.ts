import * as assert from "node:assert/strict";
import {readFileSync, readdirSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const source = readFileSync("src/card/flashcardV2.ts", "utf8");
test("removing a source lists its cards and review counts before a single source mutation", async () => {
    const snippet = source.slice(source.indexOf("const confirmFlashcardSourceRemoval ="), source.indexOf("const renderManagedCard ="));
    const requests: Array<{url: string, data: any}> = [];
    let refreshed = 0;
    let dialog: {text: string, confirm: () => Promise<boolean>};
    const controller = new AbortController();
    const run = runInNewContext(transpileModule(`${snippet}\nconfirmFlashcardSourceRemoval;`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {languages: {flashcardDirectionForward: "Forward", flashcardDirectionReverse: "Reverse",
            flashcardReviews: "Reviews", flashcardRemoveSourceTip: "Restoring the source preserves the schedule"}}},
        escapeAttr: (text: string) => text,
        escapeHtml: (text: string) => text,
        flashcardV2SourceTypeLabels: () => ({qa: "Q&A"}),
        refreshFlashcardV2Badges: () => {},
        genUUID: () => "operation",
        confirmDialog: (value: typeof dialog) => { dialog = value; },
        fetchSyncPost: async (url: string, data: any) => {
            requests.push({url, data});
            return {code: 0, data: {cards: [
                {card: {id: "one", variantKey: "forward"}, sourceType: "qa", sourceTitle: "Source", reviewState: {reps: 3}},
                {card: {id: "two", variantKey: "reverse"}, sourceType: "qa", sourceTitle: "Source", reviewState: {reps: 8}},
            ]}};
        },
    });
    await run("source", () => { refreshed++; }, controller.signal);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].data.query.root.field, "sourceID");
    assert.equal(requests[0].data.query.root.value, "source");
    assert.match(dialog.text, /Restoring the source preserves the schedule/);
    assert.match(dialog.text, /Forward<\/span><span>Reviews 3/);
    assert.match(dialog.text, /Reverse<\/span><span>Reviews 8/);
    assert.equal(await dialog.confirm(), true);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].data.sourceID, "source");
    assert.equal(requests[1].data.action, "delete");
    assert.equal(refreshed, 1);
});
test("deleted sources use a dedicated restore label in all languages", () => {
    const line = source.split("\n").find(value => value.startsWith('<span data-type="sourceLifecycle"'));
    for (const file of readdirSync("appearance/langs").filter(name => name.endsWith(".json"))) {
        const languages = JSON.parse(readFileSync(`appearance/langs/${file}`, "utf8"));
        for (const deleted of [true, false]) {
            const html = runInNewContext(`\`${line}\``, {window: {siyuan: {languages}}, deleted});
            const label = deleted ? languages.flashcardRestoreSource : languages.flashcardRemoveSource;
            assert.ok(typeof label === "string" && label.length > 0);
            assert.ok(html.includes(`aria-label="${label}"`));
            assert.ok(html.includes(deleted ? "#iconUndo" : "#iconTrashcan"));
        }
    }
    assert.doesNotMatch(line, /languages\.(restore|flashcardSourceRestore)\b/);
});

test("source restoration keeps the original source identity and lifecycle endpoint", () => {
    const snippet = source.slice(source.indexOf('if (type === "sourceLifecycle" && item.dataset.sourceId)'),
        source.indexOf('if (type === "editSource" && item.dataset.sourceId)'));
    const requests: Array<{url: string, data: {sourceID: string, action: string}}> = [];
    runInNewContext(transpileModule(`(() => {${snippet}})();`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {type: "sourceLifecycle", item: {dataset: {sourceId: "original-source"}},
        cards: [{card: {sourceID: "original-source"}, sourceStatus: "deleted"}],
        genUUID: () => "operation", reloadPage: () => {},
        fetchPost: (url: string, data: {sourceID: string, action: string}) => requests.push({url, data}),
        confirmDialog: () => assert.fail("Restoration must not gain a new confirmation flow"),
    });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/api/flashcard/manageSourceLifecycle");
    assert.equal(requests[0].data.sourceID, "original-source");
    assert.equal(requests[0].data.action, "restore");
});

test("only removed sources offer a purge and the confirmed preview is bound to its revision", async () => {
    const snippet = source.slice(source.indexOf("const confirmFlashcardSourcePurge ="), source.indexOf("export const confirmFlashcardSourceRemoval"));
    const requests: Array<{action: string, sourceID: string, purgeToken?: string, expectedRevision?: string}> = [];
    const controller = new AbortController();
    let dialog: {text: string, isDelete: boolean, confirm: () => Promise<boolean>};
    let action: {disabled: boolean, click: () => Promise<void>};
    let refreshed = 0;
    const run = runInNewContext(transpileModule(`${snippet}\naddPurgeSourceAction;`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {
        window: {siyuan: {config: {readonly: false}, languages: {
            flashcardPurgeSource: "Delete permanently", flashcardPurgeSourceTip: "Cards ${cards}, reviews ${reviews}",
        }}},
        escapeHtml: (text: string) => text.replace("<", "&lt;"),
        genUUID: () => "operation",
        confirmDialog: (value: typeof dialog) => { dialog = value; },
        refreshFlashcardV2Badges: () => {},
        fetchSyncPost: async (url: string, data: typeof requests[number]) => {
            assert.equal(url, "/api/flashcard/manageSourceLifecycle");
            requests.push(data);
            return {code: 0, data: {sourceRevision: {revisionID: "rev"}, purgePreview: {token: "token", cardCount: 3, reviewCount: 7}}};
        },
    });
    const menu = {addItem: (item: typeof action) => { action = item; }};
    const open = (sourceStatus: string, hasUnresolvedConflict = false) => run(menu, {
        card: {sourceID: "source"}, sourceStatus, sourceTitle: "<title>", hasUnresolvedConflict,
    }, () => { refreshed++; }, controller.signal);
    open("active");
    open("orphaned");
    assert.equal(action, undefined);
    open("deleted", true);
    assert.ok(action.disabled);
    open("deleted");
    await action.click();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].action, "previewPurge");
    assert.ok(dialog.isDelete);
    assert.match(dialog.text, /&lt;title>.*Cards 3, reviews 7/);
    assert.equal(await dialog.confirm(), true);
    assert.equal(requests[1].sourceID, "source");
    assert.equal(requests[1].action, "purge");
    assert.equal(requests[1].purgeToken, "token");
    assert.equal(requests[1].expectedRevision, "rev");
    assert.equal(refreshed, 1);
    controller.abort();
    assert.equal(await dialog.confirm(), false);
    assert.equal(requests.length, 2);
});
