import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, isVariableStatement, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {restoreTabPosition, saveTabPosition} from "../protyle/scroll/tabPosition";

const source = createSourceFile("backForward.ts", readFileSync("src/util/backForward.ts", "utf8"));
const names = ["currentStack", "readingPositions", "saveBackScroll", "focusStack"];
const declarations = source.statements.filter(statement => isVariableStatement(statement) &&
    statement.declarationList.declarations.some(item => names.includes(item.name.getText(source))));
const compiled = transpileModule(declarations.map(item => item.getText(source).replace(/^export /, "")).join("\n") +
    "\nglobalThis.save = saveBackScroll; globalThis.restore = focusStack;", {
    compilerOptions: {target: ScriptTarget.ES2021},
}).outputText;

test("tab visibility changes preserve a scrolled viewport including zero", () => {
    const protyle = {contentElement: {scrollTop: 1133}} as IProtyle;
    saveTabPosition(protyle);
    protyle.contentElement.scrollTop = 0;
    restoreTabPosition(protyle);
    assert.equal(protyle.contentElement.scrollTop, 1133);
    protyle.contentElement.scrollTop = 0;
    saveTabPosition(protyle);
    protyle.contentElement.scrollTop = 200;
    restoreTabPosition(protyle);
    assert.equal(protyle.contentElement.scrollTop, 0);
});

for (const changedRange of [false, true]) {
    for (const changedZoom of [false, true]) {
        test(`tablet history restores reading position with changed range ${changedRange} and zoom ${changedZoom}`, async () => {
            let visible = true;
            let switched = 0;
            let reloaded = 0;
            const protyle = {
                element: {getBoundingClientRect: () => ({height: visible ? 700 : 0})},
                contentElement: {scrollTop: 1133},
                block: {rootID: "doc", showAll: false, id: "doc"},
                wysiwyg: {element: {
                    firstElementChild: {getAttribute: () => changedRange ? "changed" : "first"},
                    lastElementChild: {getAttribute: () => "last"},
                }},
                model: {parent: {headElement: {}, parent: {switchTab: () => { switched++; visible = true; }}}},
            };
            const stack = {id: "old-caret", protyle};
            const context: any = {
                previousIsBack: false,
                forwardStack: [],
                window: {siyuan: {backStack: [stack]}},
                isPhablet: () => true,
                saveScroll: () => ({rootId: "doc", startId: "first", endId: "last", scrollTop: protyle.contentElement.scrollTop}),
                document: {contains: () => true},
                hideElements: () => {},
                getDocByScroll: (options: any) => {
                    reloaded++;
                    assert.equal(options.focus, false);
                    assert.equal(options.scrollAttr.startId, "first");
                    protyle.contentElement.scrollTop = options.scrollAttr.scrollTop;
                    options.cb();
                },
            };
            runInNewContext(compiled, context);
            context.save(protyle);
            visible = false;
            protyle.block.showAll = changedZoom;
            protyle.block.id = changedZoom ? "zoomed" : "doc";
            protyle.contentElement.scrollTop = 0;
            context.save(protyle);
            assert.equal(await context.restore({}, stack), true);
            assert.equal(protyle.contentElement.scrollTop, 1133);
            assert.equal(switched, 1);
            assert.equal(reloaded, changedRange || changedZoom ? 1 : 0);
        });
    }
}

test("saving a visible document at the top does not restore a stale cached scroll offset", async () => {
    const protyle = {
        element: {getBoundingClientRect: () => ({height: 700})},
        contentElement: {scrollTop: 0},
        block: {rootID: "doc"},
        wysiwyg: {element: {
            firstElementChild: {getAttribute: () => "first"},
            lastElementChild: {getAttribute: () => "last"},
        }},
        model: {parent: {headElement: {}, parent: {switchTab: () => {}}}},
    };
    const stack = {id: "doc", protyle};
    const context: any = {
        previousIsBack: false, forwardStack: [], window: {siyuan: {backStack: [stack]}},
        isPhablet: () => true, document: {contains: () => true}, hideElements: () => {},
        saveScroll: () => ({rootId: "doc", startId: "first", endId: "last", scrollTop: 1133}),
    };
    runInNewContext(compiled, context);
    context.save(protyle);
    protyle.contentElement.scrollTop = 500;
    await context.restore({}, stack);
    assert.equal(protyle.contentElement.scrollTop, 0);
});

for (const mode of ["body", "body-child", "other-tab", "title", "readonly", "hidden", "disabled", "desktop"]) {
    test(`history restores an editing caret without activating tablet reading: ${mode}`, async () => {
        let focused = 0;
        let switched = 0;
        const active = {isContentEditable: mode !== "readonly"};
        const block = {getBoundingClientRect: () => ({height: mode === "hidden" ? 0 : 20})};
        const body = {
            isContentEditable: true,
            contains: (node: unknown) => node === active && !["other-tab", "title"].includes(mode),
            querySelectorAll: () => [block],
        };
        const protyle = {
            disabled: mode === "disabled", element: {}, block: {rootID: "doc"},
            wysiwyg: {element: body}, toolbar: {},
            model: {parent: {headElement: {}, parent: {switchTab: () => { switched++; }}}},
        };
        const position = {start: 8, end: 22};
        const context: any = {
            isPhablet: () => mode !== "desktop",
            document: {contains: () => true, activeElement: mode === "body" ? body : active},
            hideElements: () => {}, isInEmbedBlock: () => false,
            focusHistoryBlock: (target: unknown, offset: unknown) => {
                assert.equal(target, block);
                assert.equal(offset, position);
                focused++;
            },
            scrollCenter: () => {}, getAllModels: () => ({outline: [] as unknown[]}),
        };
        if (mode === "body") body.contains = (node: unknown) => node === body;
        runInNewContext(compiled, context);
        assert.equal(await context.restore({}, {id: "paragraph", protyle, position}), true);
        assert.equal(focused, ["body", "body-child", "desktop"].includes(mode) ? 1 : 0);
        assert.equal(switched, mode === "hidden" ? 1 : 0);
    });
}
