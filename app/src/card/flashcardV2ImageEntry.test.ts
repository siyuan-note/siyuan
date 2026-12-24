import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

test("image entry only opens sources for the current block and asset", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const candidates = source.slice(source.indexOf("const loadFlashcardV2AdvancedCandidates ="),
        source.indexOf("const flashcardV2ImageSource ="));
    const imageEntry = source.slice(source.indexOf("export const openFlashcardV2ImageSource ="),
        source.indexOf("export const getFlashcardV2BadgeMenuItems ="));
    const code = transpileModule((candidates + imageEntry).replaceAll("export const", "const") +
        '\nopenFlashcardV2ImageSource("block", "assets/image.png");', {compilerOptions: {target: ScriptTarget.ES2022}}).outputText;
    const card = (sourceID: string, assetID: string, blockID: string, sourceStatus = "active") =>
        ({card: {sourceID}, sourceStatus, edit: {sourceID, sourceType: "image-occlusion",
            generationConfig: {assetID}, references: [{entityID: blockID}]}});
    const old = card("old", "assets/image.png", "block");
    const otherAsset = card("other-asset", "assets/different.png", "block");
    const otherBlock = card("other-block", "assets/image.png", "different");
    const inactive = card("inactive", "assets/image.png", "block", "deleted");

    const attempt = async (records: ReturnType<typeof card>[] | undefined) => {
        const calls: unknown[] = [];
        runInNewContext(code, {
            ensureFlashcardV2: (ready: () => void) => ready(),
            fetchFlashcardV2Data: async (_url: string, request: {query: {root: {children: unknown[]}}}) => {
                assert.deepEqual(JSON.parse(JSON.stringify(request.query.root.children)), [
                    {operator: "predicate", field: "blockID", comparator: "equal", value: "block"},
                    {operator: "predicate", field: "sourceType", comparator: "in", value: ["image-occlusion"]},
                ]);
                return records && {cards: records};
            },
            loadFlashcardV2AdvancedCandidate: async (item: ReturnType<typeof card>) => ({edit: item.edit, updatedAt: 1}),
            openFlashcardV2AdvancedSourceEditor: (_blocks: string[], edit: typeof old.edit | undefined,
                _callback: unknown, asset: string) => calls.push([edit?.sourceID, asset]),
            openFlashcardV2AdvancedSourcePicker: (_blocks: string[], edits: Array<{edit: typeof old.edit}>,
                _callback: unknown, _draft: unknown, asset: string) => calls.push([Array.from(edits, item => item.edit.sourceID), asset]),
            window: {siyuan: {languages: {flashcardLoadFailed: "failed"}}},
            showMessage: (message: string) => calls.push(message),
        });
        await new Promise(resolve => setImmediate(resolve));
        return calls;
    };
    assert.deepEqual(await attempt([otherAsset, old, otherBlock, inactive]), [["old", "assets/image.png"]]);
    assert.deepEqual(await attempt([otherAsset, otherBlock, inactive]), [[undefined, "assets/image.png"]]);
    assert.deepEqual(await attempt([old, card("second", "assets/image.png", "block")]), [[["old", "second"], "assets/image.png"]]);
    assert.deepEqual(await attempt(undefined), ["failed"]);
});
