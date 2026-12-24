import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, transpileModule} from "../../testSupport/typescript.mjs";

test("the mobile bottom bar flashcard button resumes progress before starting a new review", () => {
    const compiled = transpileModule(readFileSync("src/mobile/util/mobileBottomBar.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS},
    }).outputText;
    const exports = {} as {initMobileBottomBar: (app: object) => void};
    const app = {};
    const calls: string[] = [];
    let checkpoint: object | undefined;
    let selecting = false;
    let clickFlashcards: () => void;
    const elements = {
        mobileBottomBar: {classList: {remove: () => {}}, dataset: {}, addEventListener: () => {}},
        mobileBottomBarSpacedRepetition: {addEventListener: (_type: string, click: () => void) => { clickFlashcards = click; }},
    };
    runInNewContext(compiled, {
        exports,
        window: {addEventListener: () => {}},
        document: {getElementById: (id: keyof typeof elements) => elements[id]},
        require: () => ({
            availableFlashcardV2ReviewResume: () => checkpoint,
            resumePreviousFlashcardReview: (client: object) => { assert.equal(client, app); calls.push("resume"); },
            openCard: (client: object) => { assert.equal(client, app); calls.push("start"); },
            isMobileBlockSelecting: () => selecting,
            activeBlur: () => {},
            closePanel: () => {},
        }),
    });
    exports.initMobileBottomBar(app);

    checkpoint = {};
    clickFlashcards();
    checkpoint = undefined;
    clickFlashcards();
    selecting = true;
    clickFlashcards();
    assert.deepEqual(calls, ["resume", "start"]);
});
