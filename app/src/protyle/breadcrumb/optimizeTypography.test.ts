import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../../testSupport/loadModule";

const setup = () => {
    const calls: string[] = [];
    let show: () => void;
    let finishSave: () => void;
    let failSave: (error: Error) => void;
    const save = new Promise<void>((resolve, reject) => {
        finishSave = resolve;
        failSave = reject;
    });
    const status = {
        className: "",
        setAttribute: (key: string, value: string) => assert.deepEqual([key, value], ["role", "status"]),
        append: (text: string) => calls.push(text),
        remove: () => calls.push("remove"),
    };
    const {optimizeTypography} = loadModule<typeof import("./action")>("src/protyle/breadcrumb/action.ts", {
        document: {createElement: () => status},
        window: {siyuan: {languages: {optimizingTypography: "formatting", settingsPendingSaveError: "failed"}}},
        setTimeout: (callback: () => void, delay: number) => {
            assert.equal(delay, 300);
            show = callback;
        },
        clearTimeout: () => { show = undefined; },
        console: {error: () => {}},
        require: (name: string) => ({
            "../../constants": {Constants: {TIMEOUT_LOAD: 300}},
            "../../dialog/message": {showMessage: (text: string) => calls.push(text)},
            "../ui/hideElements": {hideElements: () => {}},
            "../util/editorSave": {registerEditorSave: () => ({flush: () => save, dispose: () => calls.push("dispose")})},
            "../../util/fetch": {fetchSyncPost: (url: string, data: {id: string}) => calls.push(url + "/" + data.id)},
        })[name] || {},
    });
    const protyle = {block: {rootID: "doc"}, element: {isConnected: true, append: (node: HTMLElement) => {
        assert.equal(node.className.includes("fn__loading"), false);
        calls.push("visible");
    }}, getInstance: () => ({flushPendingTransactions: () => calls.push("flush")})} as unknown as IProtyle;
    return {calls, protyle, run: () => optimizeTypography(protyle), show: () => show?.(), finishSave, failSave};
};

test("fast formatting saves pending edits, coalesces repeated actions and never shows a loading overlay", async () => {
    const f = setup();
    const task = f.run();
    await f.run();
    assert.deepEqual(f.calls, ["flush"]);
    f.finishSave();
    await task;
    f.show();
    assert.deepEqual(f.calls, ["flush", "/api/format/autoSpace/doc", "dispose"]);
});

test("a failed save removes the delayed status and permits another attempt", async () => {
    const f = setup();
    const task = f.run();
    f.show();
    f.failSave(new Error("failed"));
    await task;
    assert.deepEqual(f.calls, ["flush", "formatting", "visible", "failed", "dispose", "remove"]);
    await f.run();
    assert.deepEqual(f.calls.slice(-3), ["flush", "failed", "dispose"]);
});

test("switching documents while saving cancels the old indicator and request", async () => {
    const f = setup();
    const task = f.run();
    f.protyle.block.rootID = "other";
    f.show();
    f.finishSave();
    await task;
    assert.deepEqual(f.calls, ["flush", "dispose"]);
});
