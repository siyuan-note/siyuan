import * as assert from "node:assert/strict";
import {test} from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

test("prepending an ordered list item preserves its start and renumbers the original items", {
    skip: !canRunBrowser,
}, async () => {
    const sources = browserSources({
        list: "src/protyle/wysiwyg/list.ts",
        context: "src/protyle/wysiwyg/listContext.ts",
    });
    const result = await runBrowserCase(async sources => {
        const context = {};
        new Function("exports", sources.context)(context);
        let forward: IOperation[];
        let backward: IOperation[];
        const modules: Record<string, unknown> = {
            "./listContext": context,
            "../../block/util": {genEmptyBlock: () => '<div data-type="NodeParagraph"><wbr></div>'},
            "../util/selection": {getUndoFocusContext() {}, focusByWbr() {}},
            "../../util/highlightById": {scrollCenter() {}},
            "./transaction": {transaction(_protyle: IProtyle, operations: IOperation[], undo: IOperation[]) {
                forward = operations;
                backward = undo;
            }},
        };
        const api = {} as typeof import("./list");
        new Function("exports", "require", "Lute", sources.list)(api,
            (id: string) => modules[id] || {}, {NewNodeID: () => "new-item"});
        const editor = document.body;
        const protyle = {wysiwyg: {element: editor}} as IProtyle;
        const cases = [];
        for (const start of [1, 5, 0]) {
            const list = document.createElement("div");
            list.dataset.type = "NodeList";
            list.dataset.subtype = "o";
            list.innerHTML = [start, start + 1, start + 2].map((number, index) =>
                `<div data-type="NodeListItem" data-subtype="o" data-node-id="item-${index}" data-marker="${number}.">` +
                `<div class="protyle-action--order">${number}.</div></div>`).join("");
            editor.replaceChildren(list);
            const oldItems = Array.from(list.children, item => item.outerHTML);
            await api.prependListItem(protyle, list.firstElementChild as HTMLElement, document.createRange());
            const items = Array.from(list.children);
            cases.push({
                start,
                ids: items.map(item => item.getAttribute("data-node-id")),
                markers: items.map(item => item.getAttribute("data-marker")),
                labels: items.map(item => item.querySelector(".protyle-action--order").textContent),
                forwardMatches: forward.length === items.length && forward.every((op, i) =>
                    op.action === (i ? "update" : "insert") && op.data === items[i].outerHTML),
                undoMatches: backward[0].action === "delete" && backward[0].id === "new-item" &&
                    oldItems.every((html, i) => backward[i + 1].data === html),
            });
        }
        return JSON.stringify(cases);
    }, sources);
    for (const item of JSON.parse(result)) {
        const expected = [0, 1, 2, 3].map(offset => `${item.start + offset}.`);
        assert.deepEqual(item.ids, ["new-item", "item-0", "item-1", "item-2"]);
        assert.deepEqual(item.markers, expected);
        assert.deepEqual(item.labels, expected);
        assert.ok(item.forwardMatches);
        assert.ok(item.undoMatches);
    }
});
