import * as assert from "node:assert/strict";
import test from "node:test";
import {loadModule} from "../testSupport/loadModule";

test("flashcard loading skips quick requests and shares one notice until all pending requests settle", async () => {
    const notices: string[] = [];
    let show: () => void;
    const {withFlashcardLoading} = loadModule<typeof import("./flashcardLoading")>("src/card/flashcardLoading.ts", {
        require: () => ({
            Constants: {TIMEOUT_LOAD: 300},
            showMessage: (message: string, timeout: number) => {
                assert.equal(timeout, -1);
                notices.push(message);
                return "notice";
            },
            hideMessage: (id: string) => notices.push(id),
        }),
        window: {
            siyuan: {languages: {flashcardLoading: "Loading flashcards..."}},
            setTimeout: (callback: () => void, timeout: number) => {
                assert.equal(timeout, 300);
                assert.equal(show, undefined);
                show = callback;
                return 1;
            },
            clearTimeout: () => { show = undefined; },
        },
    });
    assert.equal(await withFlashcardLoading(Promise.resolve("quick")), "quick");
    assert.equal(typeof show, "undefined");
    assert.deepEqual(notices, []);
    let finish: () => void;
    let fail: (reason: Error) => void;
    const first = withFlashcardLoading(new Promise<void>(resolve => { finish = resolve; }));
    const second = withFlashcardLoading(new Promise<void>((_resolve, reject) => { fail = reject; }));
    show();
    finish();
    await first;
    assert.deepEqual(notices, ["Loading flashcards..."]);
    fail(new Error("cancelled"));
    await assert.rejects(second, /cancelled/);
    assert.deepEqual(notices, ["Loading flashcards...", "notice"]);
    assert.equal(show, undefined);
});
