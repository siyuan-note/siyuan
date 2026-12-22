import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {escapeHtml} from "../util/escape";

const compiled = transpileModule(readFileSync("src/card/flashcardV2ReviewNotice.ts", "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

const setup = () => {
    const lang = {flashcardLeechTagged: "Tagged", flashcardLeechSuspended: "Suspended",
        flashcardLeechTaggedSuspended: "Tagged and suspended", flashcardEditLater: "Edit later",
        flashcardResumeReview: "Resume review", flashcardSuspendUntilResumed: "Suspend this card"};
    const actions: string[] = [];
    let current = true;
    let hovered = false;
    let showing = true;
    let html = "";
    let timer = 0;
    const timers = new Map<number, () => void>();
    const handlers = new Map<string, () => void>();
    const controls = ["edit-later", "suspension"].map(action => ({
        dataset: {action}, disabled: false, addEventListener: (_type: string, listener: () => void) => handlers.set(action, listener),
    }));
    const content = {
        get isConnected() { return showing; },
        closest: (): null => null,
        querySelectorAll: () => controls, matches: () => hovered,
        addEventListener: (event: string, handler: () => void) => handlers.set(event, handler),
    };
    const api = {} as typeof import("./flashcardV2ReviewNotice");
    runInNewContext(compiled, {exports: api, queueMicrotask, CSS: {escape: (value: string) => value}, console,
        require: (id: string) => id === "../util/escape" ? {escapeHtml} : {
            showMessage: (markup: string) => { html = markup; },
            hideMessage: () => { showing = false; },
        },
        window: {siyuan: {languages: lang},
            setTimeout: (callback: () => void) => { timers.set(++timer, callback); return timer; },
            clearTimeout: (value: number) => timers.delete(value)},
        document: {getElementById: () => ({querySelector: () => content})},
    });
    return {
        show: (tagged: boolean, suspended: boolean) => api.showFlashcardV2LeechNotice("notice", {
            summary: "Original <card>", tagged, suspended, isCurrent: () => current,
            editLater: async () => { actions.push("edit"); },
            changeSuspension: async () => { actions.push("change"); },
        }),
        actions, controls, timers, handlers, invalidate: () => { current = false; },
        hover: (value: boolean) => { hovered = value; handlers.get(value ? "mouseenter" : "mouseleave")(); },
        get html() { return html; }, get showing() { return showing; },
    };
};

test("leech notice distinguishes actions, escapes the rated card and pauses expiry while hovered", () => {
    for (const [tagged, suspended, label] of [[true, false, "Tagged"], [false, true, "Suspended"],
        [true, true, "Tagged and suspended"]] as const) {
        const notice = setup();
        notice.show(tagged, suspended);
        assert.ok(notice.html.includes(`<strong>${label}</strong>`));
        assert.ok(notice.html.includes("Original &lt;card>"));
        assert.ok(!notice.html.includes("<card>"));
        assert.ok(notice.html.includes(suspended ? "Resume review" : "Suspend this card"));
        assert.equal(notice.timers.size, 1);
        notice.hover(true);
        assert.equal(notice.timers.size, 0);
        notice.hover(false);
        assert.equal(notice.timers.size, 1);
        Array.from(notice.timers.values())[0]();
        assert.equal(notice.showing, false);
    }
});

test("leech notice disables stale actions and allows only one current action", async () => {
    const stale = setup();
    stale.show(true, false);
    stale.invalidate();
    stale.handlers.get("suspension")();
    assert.deepEqual(stale.actions, []);
    assert.ok(stale.controls.every(control => control.disabled));
    const current = setup();
    current.show(true, false);
    current.handlers.get("edit-later")();
    current.handlers.get("suspension")();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(current.actions, ["edit"]);
    assert.equal(current.showing, false);
});
