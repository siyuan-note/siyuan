import * as assert from "node:assert/strict";
import {join} from "node:path";
import {test} from "node:test";
import {loadModule} from "../../../testSupport/loadModule";
import {getAVBindingOperations} from "./binding";
import type {IConfirmDialogOptions} from "../../../dialog/confirmDialog";

test("a detached row asks separately for each conflict and cancellation sends no transaction", async () => {
    for (const cancel of [false, true]) {
        const choices = ["row", cancel ? "cancel" : "block"];
        const operations: IOperation[] = [];
        const api = loadModule<typeof import("./confirmBinding")>(join(__dirname, "confirmBinding.ts"), {
            window: {siyuan: {languages: {globalBindingConflict: "Which value for ${name}?"}}},
            require: (name: string) => ({
                "./binding": {getAVBindingOperations},
                "../../../util/fetch": {fetchSyncPost: async () => ({code: 0, data: [
                    {name: "Author", token: "a", blockValue: "A", rowValue: "B"},
                    {name: "Weight", token: "b", blockValue: "1", rowValue: "2"},
                ]})},
                "../../../util/escape": {escapeHtmlTextAndAttr: (v: string) => v},
                "../../../dialog/confirmDialog": {confirmDialog: (options: IConfirmDialogOptions) => {
                    const choice = choices.shift();
                    if (choice === "cancel") options.cancel(undefined);
                    else if (choice === "row") options.extraAction.callback();
                    else options.confirm();
                }},
                "../../wysiwyg/transaction": {transaction: async (_: IProtyle, ops: IOperation[]) => operations.push(...ops)},
            })[name] || {},
        });
        const submitted = await api.submitAVBinding({id: "editor"} as IProtyle, "av", "row", "target", "carrier",
            {type: "block", isDetached: true, block: {content: "Row"}});
        assert.equal(submitted, !cancel);
        assert.equal(choices.length, 0);
        if (cancel) assert.equal(operations.length, 0);
        else {
            assert.equal(operations.length, 1);
            assert.equal(operations[0].context.a, "row");
            assert.equal(operations[0].context.b, "block");
        }
    }
});
