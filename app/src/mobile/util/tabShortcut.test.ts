import {readFileSync} from "node:fs";
import {join} from "node:path";
import {runInNewContext} from "node:vm";
import {it} from "node:test";
import * as assert from "node:assert/strict";
import * as ts from "../../testSupport/typescript.mjs";
import {DATABASE_ROW_COMMANDS} from "../../command/databaseRowNavigation";
import {flashcardV2CurrentCardShortcuts} from "../../card/flashcardV2State";

it("mobile global shortcuts leave the desktop tab menu and review-only bindings to their own contexts", () => {
    const calls: string[] = [];
    const exports: any = {};
    const source = ts.transpileModule(readFileSync(join(__dirname, "keydown.ts"), "utf8"), {
        compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
    }).outputText;
    const dependencies: Record<string, object> = {
        "../../boot/globalEvent/commonHotkey": {filterHotkey: () => false},
        "../../protyle/util/hotKey": {matchHotKey: () => true},
        "../../command/executor": {execByCommand: () => calls.push("native")},
        "../../command/databaseRowShortcut": {handleDatabaseRowShortcut: () => false},
        "../../command/databaseRowNavigation": {DATABASE_ROW_COMMANDS},
        "../../card/flashcardV2State": {flashcardV2CurrentCardShortcuts},
        "../editor": {getCurrentEditor: () => ({protyle: {toolbar: {}, element: {contains: () => false}}})},
        "../../command/shortcutRuntime": {dispatchPluginShortcut: () => calls.push("plugin")},
    };
    const general = Object.fromEntries(["switchTab", ...flashcardV2CurrentCardShortcuts].map(key => [key, {custom: "F8"}]));
    runInNewContext(source, {
        exports,
        window: {siyuan: {config: {keymap: {general}}}},
        require: (name: string) => dependencies[name] || {},
    });
    exports.mobileKeydown({}, {key: "F8", preventDefault: () => calls.push("prevent")});
    assert.deepEqual(calls, ["plugin"]);
});

it("can lock all encrypted notebooks without a mobile editor and ignores key repeat", () => {
    const calls: string[] = [];
    const exports = {} as {mobileKeydown(app: object, event: Partial<KeyboardEvent>): void};
    const general = {lockAllEncryptedNotebooks: {custom: "F8"}};
    const source = ts.transpileModule(readFileSync(join(__dirname, "keydown.ts"), "utf8"), {
        compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
    }).outputText;
    runInNewContext(source, {
        exports, window: {siyuan: {config: {keymap: {general}}}},
        require: () => ({
            filterHotkey: () => false, handleDatabaseRowShortcut: () => false, getCurrentEditor: (): undefined => undefined,
            DATABASE_ROW_COMMANDS, flashcardV2CurrentCardShortcuts, matchHotKey: () => true,
            execByCommand: ({command}: {command: string}) => calls.push(command),
        }),
    });
    for (const repeat of [false, true]) {
        exports.mobileKeydown({}, {key: "F8", repeat, preventDefault: () => calls.push("prevent")});
    }
    assert.deepEqual(calls, ["lockAllEncryptedNotebooks", "prevent", "prevent"]);
});
