import * as assert from "node:assert/strict";
import test from "node:test";
import {loadModule} from "../../testSupport/loadModule";

const setup = (temporary: boolean, lock = true) => {
    const actions: string[] = [];
    let resolve: () => void;
    let reject: (reason: Error) => void;
    const promise = new Promise<void>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    const {updateReadonly} = loadModule<typeof import("./action")>("src/protyle/breadcrumb/action.ts", {
        Error,
        window: {siyuan: {config: {readonly: false, editor: {readOnly: temporary}}, languages: {}}},
        require: (name: string) => ({
            "../../constants": {Constants: {CUSTOM_SY_READONLY: "custom-sy-readonly"}},
            "../../dialog/message": {showMessage: (message: string) => actions.push(message)},
            "../../util/fetch": {fetchPost: (_url: string, request: {id: string; attrs: Record<string, string>}) => {
                actions.push(request.id + "=" + request.attrs["custom-sy-readonly"]);
            }},
            "../util/onGet": {
                disabledProtyle: () => actions.push("disable"),
                enableProtyle: () => actions.push("enable"),
            },
        })[name] || {},
    });
    const protyle = {block: {rootID: "doc"}, disabled: !lock, element: {isConnected: true, getAttribute: (): null => null},
        title: {flushPendingInput: () => { actions.push("save"); return promise; }}} as unknown as IProtyle;
    const target = {querySelector: () => ({getAttribute: () => lock ? "#iconUnlock" : "#iconLock"})} as unknown as Element;
    return {actions, resolve, reject, protyle, toggle: () => updateReadonly(target, protyle)};
};

for (const temporary of [false, true]) {
    test(`waits for the title save before ${temporary ? "temporary" : "persistent"} readonly`, async () => {
        const {actions, resolve, toggle} = setup(temporary);
        const pending = toggle();
        await toggle();
        assert.deepEqual(actions, ["save"]);
        resolve();
        await pending;
        assert.deepEqual(actions, ["save", temporary ? "disable" : "doc=true"]);
    });

    test(`can unlock a ${temporary ? "temporarily" : "persistently"} readonly document without saving`, async () => {
        const {actions, toggle} = setup(temporary, false);
        await toggle();
        assert.deepEqual(actions, [temporary ? "enable" : "doc=false"]);
    });
}

test("keeps the document editable when saving the title fails", async () => {
    const {actions, reject, toggle} = setup(false);
    const pending = toggle();
    reject(new Error("Save failed"));
    await pending;
    assert.deepEqual(actions, ["save", "Save failed"]);
});

test("does not lock a different document after the title save finishes", async () => {
    const {actions, protyle, resolve, toggle} = setup(false);
    const pending = toggle();
    protyle.block.rootID = "different-doc";
    resolve();
    await pending;
    assert.deepEqual(actions, ["save"]);
});
