import * as assert from "node:assert/strict";
import {join} from "node:path";
import {test} from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

test("menu history follows editor focus and leaves ordinary controls to native undo and redo", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const result = await runBrowserCase(async sources => {
        document.body.innerHTML = '<div id="first" contenteditable="true">First</div>' +
            '<div id="second" contenteditable="true">Second<textarea id="inline"></textarea>' +
            '<button id="button" contenteditable="false">Button</button></div><input id="search">';
        const exports = {} as typeof import("./menuHistory");
        new Function("exports", sources.history)(exports);
        const calls: string[] = [];
        for (const id of ["first", "second"]) {
            const editor = {undo: {
                undo: () => calls.push(id + " undo"),
                redo: () => calls.push(id + " redo"),
            }} as unknown as IProtyle;
            exports.bindEditorHistory(editor, document.getElementById(id));
        }
        document.getElementById("first").focus();
        const firstUndo = exports.dispatchEditorHistory("undo");
        document.getElementById("second").focus();
        const secondRedo = exports.dispatchEditorHistory("redo");
        document.getElementById("button").focus();
        const button = exports.dispatchEditorHistory("undo");
        const native = ["inline", "search"].map(id => {
            const field = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement;
            field.focus();
            document.execCommand("insertText", false, id);
            const undo = exports.dispatchEditorHistory("undo");
            if (!undo) {
                document.execCommand("undo");
            }
            const afterUndo = field.value;
            const redo = exports.dispatchEditorHistory("redo");
            if (!redo) {
                document.execCommand("redo");
            }
            return [undo, redo, afterUndo, field.value];
        });
        return JSON.stringify({firstUndo, secondRedo, button, native, calls});
    }, browserSources({history: join(__dirname, "menuHistory.ts")}));
    assert.deepEqual(JSON.parse(result), {
        firstUndo: true,
        secondRedo: true,
        button: false,
        native: [[false, false, "", "inline"], [false, false, "", "search"]],
        calls: ["first undo", "second redo"],
    });
});
