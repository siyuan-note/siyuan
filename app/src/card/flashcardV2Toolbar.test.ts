import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "typescript";

const source = readFileSync("src/card/flashcardV2.ts", "utf8");
const start = source.indexOf("let flashcardReviewPickerPending =");
const end = source.indexOf("export const openFlashcardV2ReviewSets =", start);
const compiled = transpileModule(source.slice(start, end).replaceAll("export const", "const") +
    "\n({openFlashcardV2ReviewPicker, openFlashcardV2ToolbarMenu});", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

const launcher = (preferredReviewSetID?: string) => {
    let lists = 0;
    let dialogs = 0;
    let resolveList: () => void;
    let resolved = false;
    let close: () => void;
    const sessions: [string, string][] = [];
    const config = {flashcard: {preferredReviewSetID}};
    const languages = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    const testState = runInNewContext(compiled, {
        window: {siyuan: {config, languages, dialogs: []}},
        isMobile: () => false,
        ensureFlashcardV2: (callback: () => void) => callback(),
        readFlashcardV2Revision: (value: unknown) => value,
        getFlashcardDeckDisplayName: (payload: {name: string}) => payload.name,
        isFlashcardReviewSet: () => true,
        availableFlashcardV2ReviewResume: (): undefined => undefined,
        flashcardV2ReviewOptionsHTML: () => "",
        flashcardV2StudyOrderHTML: () => "",
        bindFlashcardV2ReviewOptions: () => () => ({}),
        fetchSyncPost: async (url: string, payload: {entityID?: string}) => {
            assert.equal(url, "/api/flashcard/getEntity");
            const found = payload.entityID === "preferred";
            return {code: 0, data: {found, revision: found ?
                {entityID: "preferred", payload: {name: "Chosen deck", defaultReviewMode: "reinforcement"}} : null}};
        },
        fetchPost: (url: string, _params: unknown, callback: (r: object) => void) => {
            assert.equal(url, "/api/flashcard/listEntities");
            lists++;
            return new Promise<void>(resolve => {
                resolveList = () => {
                    if (resolved) { return; }
                    resolved = true;
                    callback({data: {entities: []}});
                    resolve();
                };
            });
        },
        openFlashcardV2ReviewSession: (_app: unknown, id: string, _name: string, options: {reviewMode: string}) => {
            sessions.push([id, options.reviewMode]);
        },
        Dialog: class {
            element = {isConnected: true, querySelectorAll: (): never[] => [], querySelector: () => ({}), addEventListener() {}};
            constructor(options: {destroyCallback: () => void}) {
                dialogs++;
                close = () => { this.element.isConnected = false; options.destroyCallback(); };
            }
        },
    }) as {openFlashcardV2ReviewPicker: (app: object, usePreferred?: boolean) => void};
    return {sessions, show: (preferred = true) => testState.openFlashcardV2ReviewPicker({}, preferred),
        listCount: () => lists, dialogCount: () => dialogs, finishList: () => resolveList(), close: () => close()};
};

test("toolbar opens a valid preferred deck using the deck's review mode", async () => {
    const h = launcher("preferred");
    h.show();
    h.show();
    await tick();
    assert.deepEqual(h.sessions, [["preferred", "reinforcement"]]);
    assert.equal(h.listCount(), 0);
});

test("unavailable or bypassed preference uses a single picker for concurrent clicks", async () => {
    for (const [preferred, usePreferred] of [[undefined, true], ["missing", true], ["preferred", false]] as const) {
        const h = launcher(preferred);
        h.show(usePreferred);
        h.show(usePreferred);
        await tick();
        assert.equal(h.listCount(), 1);
        h.finishList();
        await tick();
        h.show(usePreferred);
        assert.equal(h.dialogCount(), 1);
        assert.equal(h.listCount(), 1);
        assert.deepEqual(h.sessions, []);
        h.close();
        h.show(usePreferred);
        await tick();
        assert.equal(h.listCount(), 2);
    }
});
