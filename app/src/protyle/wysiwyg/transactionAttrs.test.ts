import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, isVariableStatement, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {isHandlerIALAttribute} from "../util/ialAttributes";
import {DOMFixture} from "../render/av/testDOM";

const source = createSourceFile("transaction.ts", readFileSync("src/protyle/wysiwyg/transaction.ts", "utf8"));
const declaration = source.statements.find(statement => isVariableStatement(statement) &&
    statement.declarationList.declarations.some(item => item.name.getText(source) === "syncBlockAttrs"));
const attribute = "custom-sy-list-mindmap";
const metadataAttribute = "custom-sy-list-mindmap-data";
const viewportHeight = "custom-sy-table-height";
const fitWidth = "custom-sy-table-fit-width";
const context = {Constants: {CUSTOM_SY_LIST_MINDMAP: attribute, CUSTOM_SY_LIST_MINDMAP_DATA: metadataAttribute,
    CUSTOM_SY_TABLE_HEIGHT: viewportHeight, CUSTOM_SY_TABLE_FIT_WIDTH: fitWidth},
    sync: undefined as any};
runInNewContext(transpileModule(declaration.getText(source) + "\nglobalThis.sync = syncBlockAttrs;", {
    compilerOptions: {target: ScriptTarget.ES2021},
}).outputText, context);

const applyDeclaration = source.statements.find(statement => isVariableStatement(statement) &&
    statement.declarationList.declarations.some(item => item.name.getText(source) === "applyBlockAttributes"));
const applyContext = {isHandlerIALAttribute, apply: undefined as any};
runInNewContext(transpileModule(applyDeclaration.getText(source) + "\nglobalThis.apply = applyBlockAttributes;", {
    compilerOptions: {target: ScriptTarget.ES2021},
}).outputText, applyContext);

test("document tag transactions refresh header chips for deletion, undo and redo", () => {
    const rendered: string[] = [];
    const protyle = {block: {rootID: "document"}, background: {ial: {tags: "idea"},
        render: (ial: {tags: string}, id: string) => { assert.equal(id, "document"); rendered.push(ial.tags); }}};
    for (const tags of ["", "idea", ""]) {
        context.sync({}, {action: "setAttrs", id: "document", data: JSON.stringify({tags})}, protyle);
    }
    context.sync({}, {action: "setAttrs", id: "other-document", data: '{"tags":"other"}'}, protyle);
    assert.deepEqual(rendered, ["", "idea", ""]);
});

test("mind map view transactions synchronize matching blocks when toggling, undoing and redoing", () => {
    const copies = [new Map<string, string>(), new Map<string, string>()];
    const root = {
        querySelectorAll(selector: string) {
            assert.equal(selector, '[data-node-id="list-id"]');
            return copies.map(attrs => ({
                setAttribute: (name: string, value: string) => attrs.set(name, value),
                removeAttribute: (name: string) => attrs.delete(name),
            }));
        },
    };
    for (const value of ["1", "", "1", ""]) {
        context.sync(root, {action: "setAttrs", id: "list-id", data: JSON.stringify({[attribute]: value})});
        copies.forEach(attrs => assert.equal(attrs.get(attribute), value || undefined));
    }
});

test("unrelated attribute transactions preserve the mind map view", () => {
    const attrs = new Map([[attribute, "1"]]);
    const root = {querySelectorAll: () => [{
        setAttribute: (name: string, value: string) => attrs.set(name, value),
        removeAttribute: (name: string) => attrs.delete(name),
    }]};
    context.sync(root, {action: "setAttrs", id: "list-id", data: JSON.stringify({style: "color: red", fold: "1"})});
    assert.equal(attrs.get(attribute), "1");
    assert.equal(attrs.get("style"), "color: red");
    assert.equal(attrs.get("fold"), "1");
});

test("table viewport changes, undo and redo synchronize without replacing content", () => {
    const copies = [new Map([["custom-pinthead", "true"]]), new Map([["custom-pinthead", "true"]])];
    const root = {querySelectorAll: (selector: string) => {
        assert.equal(selector, '[data-node-id="table-id"]');
        return copies.map(attrs => ({
            setAttribute: (name: string, value: string) => attrs.set(name, value),
            removeAttribute: (name: string) => attrs.delete(name),
        }));
    }};
    for (const [height, fit] of [["240px", "true"], ["", ""], ["240px", "true"], ["160px", "true"]]) {
        context.sync(root, {action: "setAttrs", id: "table-id", data: JSON.stringify({[viewportHeight]: height, [fitWidth]: fit})});
        for (const attrs of copies) {
            assert.equal(attrs.get(viewportHeight), height || undefined);
            assert.equal(attrs.get(fitWidth), fit || undefined);
            assert.equal(attrs.get("custom-pinthead"), "true");
        }
    }
});

test("table fit menu preserves widths and records a reversible attribute change", () => {
    const source = readFileSync("src/menus/protyle.ts", "utf8");
    const start = source.lastIndexOf("otherMenus.push({", source.indexOf('id: "tableFitWidth"'));
    const end = source.indexOf("if (!alignWholeTable)", start);
    assert.ok(start >= 0 && end > start);
    const snippet = transpileModule(source.slice(start, end), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const attrs = new Map([["data-node-id", "table-id"]]);
    const node = {
        isConnected: true,
        getAttribute: (name: string) => attrs.get(name),
        setAttribute: (name: string, value: string) => attrs.set(name, value),
        removeAttribute: (name: string) => attrs.delete(name),
    };
    const transactions: Array<{operations: IOperation[], undo: IOperation[]}> = [];
    const transaction = (_protyle: unknown, operations: IOperation[], undo: IOperation[]) => transactions.push({operations, undo});
    const protyle = {disabled: false};
    const create = () => {
        const otherMenus: IMenu[] = [];
        runInNewContext(snippet, {otherMenus, nodeElement: node, protyle, transaction,
            Constants: context.Constants, fitWidth: attrs.get(fitWidth) === "true",
            window: {siyuan: {languages: {tableFitWidth: "Fit to page width"}}}});
        return otherMenus[0];
    };
    for (const [before, after] of [["", "true"], ["true", ""]]) {
        const item = create();
        assert.equal(item.checked, before === "true");
        item.click(undefined, undefined);
        assert.equal(attrs.get(fitWidth), after || undefined);
        assert.deepEqual(JSON.parse(JSON.stringify(transactions.at(-1))), {
            operations: [{action: "setAttrs", id: "table-id", data: JSON.stringify({[fitWidth]: after})}],
            undo: [{action: "setAttrs", id: "table-id", data: JSON.stringify({[fitWidth]: before})}],
        });
    }
    protyle.disabled = true;
    create().click(undefined, undefined);
    assert.equal(transactions.length, 2);
});

test("kernel metadata cleanup and undo synchronize across editor copies", () => {
    const attrs = new Map<string, string>();
    const root = {querySelectorAll: () => [{
        setAttribute: (name: string, value: string) => attrs.set(name, value),
        removeAttribute: (name: string) => attrs.delete(name),
    }]};
    for (const value of ['{"version":1,"nodes":{},"relations":[]}', '{"version":1,"nodes":{"a":{}},"relations":[]}']) {
        context.sync(root, {action: "setAttrs", id: "list-id", data: JSON.stringify({[metadataAttribute]: value})});
        assert.equal(attrs.get(metadataAttribute), value);
    }
});

test("updateAttrs never applies handler-named attributes", () => {
    const attrs = new Map<string, string>();
    const element = {setAttribute: (name: string, value: string) => { attrs.set(name, value); }};
    applyContext.apply(element, {
        new: {bookmark: "b", "custom-foo": "c", onmouseover: "window.xssFired=true", OnClick: "x"},
    });
    assert.deepEqual([...attrs.entries()], [["bookmark", "b"], ["custom-foo", "c"]]);
});

test("database attribute updates restore the flashcard badge after rebuilding block and title attributes", () => {
    const onTransaction = source.statements.find(statement => isVariableStatement(statement) &&
        statement.declarationList.declarations.some(item => item.name.getText(source) === "onTransaction"));
    const document = new DOMFixture();
    const title = document.createElement("div");
    const root = document.createElement("div");
    root.innerHTML = '<div data-node-id="heading" data-type="NodeHeading"><div class="protyle-attr"></div></div>';
    title.innerHTML = '<div class="protyle-attr"></div>';
    const block = root.firstElementChild;
    const renderFlashcardV2Badge = (element: typeof title) => {
        assert.ok(element.querySelector(".protyle-attr--av"));
        const badge = document.createElement("button");
        badge.setAttribute("data-flashcard-badge", "");
        element.querySelector(".protyle-attr").append(badge);
    };
    const noop = (): undefined => undefined;
    const sandbox = {onTransaction: undefined as typeof import("./transaction").onTransaction,
        isHandlerIALAttribute, escapeHtmlTextAndAttr: (text: string) => text, renderFlashcardV2Badge,
        Constants: {ZWSP: "\u200b"}, invalidateTrackedRangesByOperations: noop, invalidateViewFoldRequests: noop,
        handleViewFoldSourceOperation: noop, syncBlockDirection: noop, applyViewFoldStates: noop,
        isUndoViewportPreserved: noop, queueHeadingNumberRefresh: noop, refreshHeadingFoldIndicators: noop,
        queuePreRefCounts: noop, shouldReloadForEmbedConversion: noop, shouldReloadForHeadingBatch: noop, MERMAID_LAYOUT_ATTR: "mermaid-layout",
    };
    runInNewContext(transpileModule([applyDeclaration, onTransaction].map(item => item.getText(source).replace(/^export /, "")).join("\n") +
        "\nglobalThis.onTransaction = onTransaction;", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText, sandbox);
    const protyle = {block: {rootID: "document"}, title: {element: title},
        wysiwyg: {element: root, renderCustom: noop}} as unknown as IProtyle;
    for (const [id, element] of [["heading", block], ["document", title]] as const) {
        element.querySelector(".protyle-attr").innerHTML = "<button data-flashcard-badge></button>";
        sandbox.onTransaction(protyle, [{action: "updateAttrs", id,
            data: {old: {}, new: {"custom-avs": "database", "av-names": "Database"}}}], false);
        assert.equal(element.querySelectorAll("[data-flashcard-badge]").length, 1);
        assert.ok(element.querySelector(".protyle-attr--av"));
    }
});
