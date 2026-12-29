import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";

const source = readFileSync(__dirname + "/util.ts", "utf8");
const code = transpileModule(source.slice(source.indexOf("const scrollToCurrent ="),
    source.indexOf("export const replace =")).replace("const renderNextSearchMark =", "export const renderNextSearchMark ="), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;

test("search preview applies query, attributes and title after navigation without taking focus", () => {
    const callbacks: Array<(response: unknown) => void> = [];
    let render: {beforeAVRender: () => void, afterCB: () => void, isValid: () => boolean, suppressFocus: boolean};
    const applied: string[] = [];
    let current = true;
    const protyle = {notebookId: "box", scroll: {lastScrollTop: 3}, query: {key: "old"},
        contentElement: {classList: {add() {}, remove() {}}}, options: {render: {title: true}},
        title: {render: (_owner: unknown, _response: unknown, suppressFocus: boolean) => {
            assert.equal(suppressFocus, true);
            applied.push("title");
        }}, wysiwyg: {renderCustom: () => applied.push("attributes")}};
    const api: {getArticle?: (options: unknown) => void} = {};
    runInNewContext(code, {exports: api,
        window: {siyuan: {config: {editor: {dynamicLoadBlocks: 128}}}}, Constants: {CB_GET_HTML: "html"},
        beginSearchPreviewRequest: () => () => current,
        checkFold: (_id: string, callback: (zoom: boolean) => void) => callback(false),
        addLoading: () => {}, isEncryptedBox: () => false, isSupportCSSHL: () => true,
        fetchPost: (_url: string, _data: unknown, callback: typeof callbacks[number]) => callbacks.push(callback),
        onGet: (options: typeof render) => { render = options; },
    });
    api.getArticle({id: "new-root", edit: {protyle}, value: "new"});
    callbacks[0]({code: 0, data: {ial: {title: "New title"}}});
    callbacks[1]({code: 0, data: {rootID: "new-root"}});
    assert.equal(render.suppressFocus, true);
    assert.equal(protyle.query.key, "old");
    assert.deepEqual(applied, []);
    render.beforeAVRender();
    assert.equal(protyle.query.key, "new");
    assert.deepEqual(applied, ["attributes"]);
    render.afterCB();
    assert.deepEqual(applied, ["attributes", "title"]);
    assert.equal(render.isValid(), true);
    current = false;
    assert.equal(render.isValid(), false);
});

test("search preview reveals only the current result after positioning or a render error", async () => {
    type Preview = {beforeAVRender: () => void, afterAVRender: () => Promise<void>, onAVRenderError: () => void};
    const responses: Array<(response: unknown) => void> = [];
    const previews: Preview[] = [];
    const positions: Array<() => void> = [];
    const classes = new Set<string>();
    const calls: string[] = [];
    const ranges: Range[] = [];
    let request = 0;
    const protyle = {
        scroll: {lastScrollTop: 0}, options: {render: {title: false}},
        contentElement: {
            classList: {
                add: (name: string) => classes.add(name),
                remove: (name: string) => { calls.push("show"); classes.delete(name); },
            },
            getBoundingClientRect: () => ({top: 0, height: 200}),
        },
        highlight: {ranges},
    };
    const api: {getArticle?: (options: unknown) => void} = {};
    runInNewContext(code, {exports: api,
        window: {siyuan: {config: {editor: {dynamicLoadBlocks: 128}}}}, Constants: {CB_GET_HTML: "html"},
        beginSearchPreviewRequest: () => {
            const id = ++request;
            return () => request === id;
        },
        checkFold: (_id: string, callback: (zoom: boolean) => void) => callback(false),
        addLoading: () => {}, isEncryptedBox: () => false, isSupportCSSHL: () => true,
        fetchPost: (_url: string, _data: unknown, callback: typeof responses[number]) => responses.push(callback),
        onGet: (preview: Preview) => previews.push(preview),
        locateSearchAVPreview: async (): Promise<undefined> => undefined,
        searchMarkRender: (_owner: unknown, _keywords: string[], _id: string, position: () => void) => positions.push(position),
        highlightById: (_owner: unknown, id: string) => {
            assert.ok(classes.has("fn__hidden"));
            calls.push("position " + id);
        },
        ResizeObserver: class { observe() {} disconnect() {} },
        setTimeout: () => {},
    });
    Object.assign(protyle, {wysiwyg: {element: {}}});
    const preview = async (id: string) => {
        api.getArticle({id, edit: {protyle}});
        responses.at(-1)({code: 0, data: {ial: {}}});
        responses.at(-1)({code: 0, data: {keywords: ["match"]}});
        const result = previews.at(-1);
        result.beforeAVRender();
        await result.afterAVRender();
        assert.ok(classes.has("fn__hidden"));
        return result;
    };
    const first = await preview("first");
    await preview("next");
    first.onAVRenderError();
    positions[0]();
    assert.ok(classes.has("fn__hidden"));
    assert.deepEqual(calls, []);
    positions[1]();
    assert.equal(classes.has("fn__hidden"), false);
    assert.deepEqual(calls, ["position next", "show"]);

    const failed = await preview("failed");
    failed.onAVRenderError();
    assert.equal(classes.has("fn__hidden"), false);
});

test("search breadcrumbs follow identical hits across results and wrap without moving focus", {skip: !canRunBrowser}, async () => {
    const output = await runBrowserCase(async sources => {
        const input = document.createElement("input");
        const editor = document.createElement("div");
        editor.className = "protyle-wysiwyg";
        editor.id = "searchPreview";
        document.body.append(input, editor);
        input.focus();
        Object.assign(window, {siyuan: {config: {editor: {dynamicLoadBlocks: 128}}}});
        const requested: string[] = [];
        const dependencies: any = {
            refreshUndoButtons() {}, waitForPendingTransactions: async () => {},
            fetchPost: (_url: string, data: {id: string}) => requested.push(data.id),
            restoreTableVirtualizationDOM() {}, getNoContainerElement: (element: Element) => element,
        };
        for (const module of [sources.closest, sources.breadcrumb, sources.marks]) {
            new Function("exports", "require", module)(dependencies, () => dependencies);
        }
        const breadcrumb = Object.create(dependencies.Breadcrumb.prototype);
        breadcrumb.renderRequestID = 0;
        breadcrumb.element = document.createElement("div");
        const protyle = {
            element: editor, wysiwyg: {element: editor}, contentElement: editor, breadcrumb,
            options: {render: {breadcrumb: true}}, block: {rootID: "doc", id: ""}, scroll: {},
            highlight: {mark: new Highlight(), markHL: new Highlight(), ranges: [] as Range[], rangeIndex: 0,
                styleElement: document.createElement("style")},
        };
        for (const css of [true, false]) {
            protyle.highlight.ranges = [];
            const api: any = {};
            let ready: () => void;
            const context = {
                ...dependencies, exports: api, isSupportCSSHL: () => css, Constants: {CB_GET_HTML: "html"},
                beginSearchPreviewRequest: () => () => true, isEncryptedBox: () => false, addLoading() {},
                checkFold: (_id: string, cb: (zoom: boolean) => void) => cb(false),
                fetchPost: (_url: string, _data: unknown, cb: (response: unknown) => void) => cb({code: 0, data: {keywords: ["same"]}}),
                onGet: async (options: any) => {
                    options.beforeAVRender();
                    await breadcrumb.render(protyle);
                    await options.afterAVRender();
                    if (!css) ready();
                },
                locateSearchAVPreview: async (): Promise<undefined> => undefined,
                searchMarkRender: (owner: unknown, keys: string[], id: string, position: () => void) =>
                    dependencies.searchMarkRender(owner, keys, id, () => { position(); ready(); }),
            };
            new Function(...Object.keys(context), sources.preview)(...Object.values(context));
            const check = async (id: string) => {
                await Promise.resolve();
                if (requested.length !== 1 || requested[0] !== id || document.activeElement !== input) {
                    throw Error(`CSS highlights: ${css}, expected ${id}, requested ${requested} or lost focus`);
                }
                requested.length = 0;
            };
            for (const id of ["first", "second"]) {
                protyle.block.id = id;
                editor.innerHTML = ["first", "second", "third"].map(block =>
                    `<div data-type="NodeParagraph" data-node-id="${block}">${css ? "same" : '<span data-type="search-mark">same</span>'}</div>`).join("");
                await new Promise<void>(resolve => {
                    ready = resolve;
                    api.getArticle({id, edit: {protyle}, value: "same"});
                });
                await check(id);
            }
            for (const id of ["third", "first", "second"]) {
                api.renderNextSearchMark({id: "second", edit: {protyle}});
                await check(id);
                await breadcrumb.render(protyle, true);
                await check(id);
            }
            getSelection().collapse(editor.lastElementChild.firstChild, 0);
            await breadcrumb.render(protyle);
            await check("third");
            getSelection().removeAllRanges();
        }
        return "Passed";
    }, {...browserSources({
        closest: "src/protyle/util/hasClosest.ts", breadcrumb: "src/protyle/breadcrumb/index.ts",
        marks: "src/protyle/render/searchMarkRender.ts",
    }), preview: code}, "", {show: false});
    assert.match(output, /Passed/);
});
