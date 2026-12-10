import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../../testSupport/loadModule";

const setup = () => {
    const editor = Object.assign(new EventTarget(), {isConnected: true});
    const protyle = {element: editor, wysiwyg: {element: {contains: (target: unknown) => target === editor}},
        block: {rootID: "doc"}} as unknown as IProtyle;
    let flushes = 0;
    let scheduled: () => Promise<void>;
    const requests: {rootID: string; done: () => void; canApply: () => boolean}[] = [];
    const {createPushedDocumentReload} = loadModule<typeof import("./pushedReload")>(
        "src/protyle/util/pushedReload.ts", {
            setTimeout: (run: () => Promise<void>) => scheduled = run,
            clearTimeout: (): void => { scheduled = undefined; },
            require: (name: string) => name === "./reload" ? {
                reloadProtyle: (_protyle: IProtyle, _focus: boolean, _updateReadonly: boolean, done: () => void,
                                 _fail: () => void, canApply: () => boolean) => requests.push({
                    rootID: _protyle.block.rootID, done, canApply,
                }),
            } : {Constants: {TIMEOUT_INPUT: 256}},
        });
    const request = createPushedDocumentReload(protyle, async () => { flushes++; }, () => false);
    return {request, protyle, requests, input: (type: string) => editor.dispatchEvent(new Event(type)),
        scheduled: () => scheduled, flushes: () => flushes};
};

const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve));

test("pushed reload waits for composition and combines multiple requests", async () => {
    const fixture = setup();
    fixture.input("compositionstart");
    fixture.request("doc");
    fixture.input("input");
    fixture.request("doc");
    assert.equal(fixture.scheduled(), undefined);
    assert.equal(fixture.flushes(), 0);
    fixture.input("compositionend");
    const run = fixture.scheduled()();
    await nextTurn();
    assert.equal(fixture.flushes(), 1);
    assert.equal(fixture.requests.length, 1);
    assert.equal(fixture.requests[0].canApply(), true);
    fixture.requests[0].done();
    await run;
    assert.equal(fixture.scheduled(), undefined);
});

test("input while a pushed reload is reading invalidates the response and flushes again", async () => {
    const fixture = setup();
    fixture.request("doc");
    const run = fixture.scheduled()();
    await nextTurn();
    fixture.input("compositionstart");
    assert.equal(fixture.requests[0].canApply(), false);
    fixture.requests[0].done();
    await run;
    assert.equal(fixture.scheduled(), undefined);
    fixture.input("compositionend");
    fixture.input("input");
    const retry = fixture.scheduled()();
    await nextTurn();
    assert.equal(fixture.requests[1].canApply(), true);
    assert.equal(fixture.flushes(), 2);
    fixture.requests[1].done();
    await retry;
});

test("a pushed refresh discards the old document response after navigating away", async () => {
    const fixture = setup();
    fixture.request("doc");
    const run = fixture.scheduled()();
    await nextTurn();
    fixture.protyle.block.rootID = "other";
    fixture.request("other");
    assert.equal(fixture.requests[0].canApply(), false);
    fixture.requests[0].done();
    await run;
    const next = fixture.scheduled()();
    await nextTurn();
    assert.deepEqual(fixture.requests.map(r => r.rootID), ["doc", "other"]);
    fixture.requests[1].done();
    await next;
});
