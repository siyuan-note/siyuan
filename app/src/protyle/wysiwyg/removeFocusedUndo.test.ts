import * as assert from "node:assert/strict";
import {test} from "node:test";
import {compileModule, evaluateModule} from "../../testSupport/loadModule";

const program = compileModule("src/protyle/wysiwyg/remove.ts");

const removeSelectedBlock = async (options: {
    focused: boolean;
    type: "NodeHeading" | "NodeParagraph";
    previous?: string;
    lookupCode?: number;
    parentHeading?: string;
    includeFollowingBlock?: boolean;
}) => {
    const callbacks: (() => void)[] = [];
    const calls: string[] = [];
    const deleted: IOperation[] = [];
    const restored: IOperation[] = [];
    const root = {
        childElementCount: options.includeFollowingBlock ? 2 : 1,
        get lastElementChild(): null { return null; },
        classList: {contains: (name: string) => name === "protyle-wysiwyg"},
        getAttribute: (): null => null,
        querySelectorAll: (): unknown[] => selected,
        contains: () => true,
        insertAdjacentElement: () => { root.childElementCount++; },
    };
    const makeBlock = (id: string, type: string) => ({
        parentElement: root,
        isConnected: true,
        outerHTML: "<div>Target</div>",
        classList: {contains: (name: string) => name === "protyle-wysiwyg--select"},
        getAttribute: (name: string) => name === "data-node-id" ? id : name === "data-type" ? type : null,
        querySelector: (): null => null,
        remove: () => { root.childElementCount--; },
    });
    const block = makeBlock("target", options.type);
    const selected = [block];
    if (options.includeFollowingBlock) {
        selected.push(makeBlock("following", "NodeParagraph"));
    }
    const noop = () => {};
    const modules = {
        "./getBlock": {
            getTopAloneElement: (element: unknown) => element,
            getPreviousBlockSibling: (): null => null,
            getParentBlock: () => root,
            getEmbedChildOperationParentID: (): undefined => undefined,
        },
        "../util/hasClosest": {isInEmbedBlock: () => false, hasClosestByClassName: (): null => null},
        "../ui/hideElements": {hideElements: noop},
        "../util/selection": {focusBlock: noop, focusByWbr: noop},
        "../scroll/preventScroll": {preventScroll: noop},
        "./blockSelection": {getDeleteSelectionCandidate: (): undefined => undefined},
        "./tabsRemoval": {
            captureTabsRemoval: () => ({
                normalize: noop,
                operations: (doOperations: IOperation[], undoOperations: IOperation[]) => ({doOperations, undoOperations}),
            }),
        },
        "../../block/util": {genEmptyElement: () => ({outerHTML: "<div></div>"})},
        "../../constants": {Constants: {TIMEOUT_INPUT: 256, TIMEOUT_COUNT: 1000}},
        "../../util/fetch": {
            fetchSyncPost: (url: string, data: unknown) => {
                calls.push(url);
                assert.equal(JSON.stringify(data), JSON.stringify({id: "target", notebook: "notebook"}));
                return Promise.resolve({code: options.lookupCode || 0,
                    data: {parentID: "doc", previousID: options.previous || ""}});
            },
        },
        "../util/transactionQueue": {waitForPendingTransactions: () => { calls.push("wait"); }},
        "../../menus/protyle": {zoomOut: ({id}: {id: string}) => { calls.push(id); }},
        "./transaction": {
            transaction: (_protyle: unknown, doOperations: IOperation[], undoOperations: IOperation[]) => {
                deleted.push(...doOperations);
                restored.push(...undoOperations);
            },
        },
    };
    const {removeBlock} = evaluateModule<typeof import("./remove")>(program, {
        require: (name: keyof typeof modules) => modules[name] || {},
        setTimeout: (callback: () => void) => callbacks.push(callback),
        document: {contains: () => true},
        Lute: {NewNodeID: () => "empty"},
    });
    const view = {rootID: "doc", id: options.focused ? "target" : "doc", showAll: options.focused,
        parentID: "doc", parent2ID: options.parentHeading};
    const protyle = {wysiwyg: {element: root}, element: root, options: {}, notebookId: "notebook",
        block: view} as unknown as IProtyle;
    const removed = await removeBlock(protyle, block as unknown as Element, {} as Range, "Delete", true);
    return {removed, deleted, restored, calls, callbacks, root, view};
};

for (const type of ["NodeHeading", "NodeParagraph"] as const) {
    test(`deleting a focused ${type} records its actual previous sibling for undo`, async () => {
        const result = await removeSelectedBlock({focused: true, type, previous: "previous"});
        assert.equal(result.removed, true);
        assert.equal(result.deleted[0].id, "target");
        assert.equal(result.restored[0].previousID, "previous");
        assert.equal(result.restored[0].parentID, "doc");
        assert.deepEqual(result.calls, ["wait", "/api/block/getBlockRelevantIDs"]);
    });
}

test("deleting the first block of a full document requires no sibling lookup", async () => {
    const result = await removeSelectedBlock({focused: false, type: "NodeParagraph"});
    assert.equal(result.removed, true);
    assert.deepEqual(result.calls, []);
    assert.equal(result.restored[1].previousID, "");
});

test("multiple selected blocks at the focus boundary share the previous sibling for reverse insertion", async () => {
    const result = await removeSelectedBlock({focused: true, type: "NodeHeading", previous: "previous",
        includeFollowingBlock: true});
    assert.equal(result.removed, true);
    assert.deepEqual(result.restored.map(({id, previousID}) => [id, previousID]),
        [["following", "previous"], ["target", "previous"]]);
});

test("leaves the selected focus block intact if its position cannot be read", async () => {
    const result = await removeSelectedBlock({focused: true, type: "NodeHeading", lookupCode: -1});
    assert.equal(result.removed, false);
    assert.equal(result.root.childElementCount, 1);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(result.restored, []);
});

test("deleting the only focused block returns to the document when there is no parent heading", async () => {
    const result = await removeSelectedBlock({focused: true, type: "NodeParagraph"});
    result.callbacks[0]();
    assert.deepEqual(result.calls, ["wait", "/api/block/getBlockRelevantIDs", "doc"]);
});

test("pending navigation after deletion leaves a different focus view alone", async () => {
    const result = await removeSelectedBlock({focused: true, type: "NodeHeading", parentHeading: "parent-heading"});
    result.view.id = "different";
    result.callbacks[0]();
    assert.deepEqual(result.calls, ["wait", "/api/block/getBlockRelevantIDs"]);
});

test("delayed dynamic loading tolerates an empty focus view", async () => {
    const result = await removeSelectedBlock({focused: true, type: "NodeParagraph"});
    assert.doesNotThrow(result.callbacks.at(-1));
});
