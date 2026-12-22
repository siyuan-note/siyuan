import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {setImmediate} from "node:timers/promises";
import {runInNewContext} from "node:vm";
import {createSourceFile, getNameOfDeclaration, isClassDeclaration, isVariableStatement, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {getAVBindingCandidateSubtype} from "../render/av/cellValue";

const extend = createSourceFile("extend.ts", readFileSync(join(__dirname, "extend.ts"), "utf8"));
const functions = ["genHintItemHTML", "hintRef"].map(name => extend.statements.find(statement =>
    isVariableStatement(statement) && statement.declarationList.declarations.some(item => item.name.getText(extend) === name))
    .getText(extend).replace("export ", ""));
const index = createSourceFile("index.ts", readFileSync(join(__dirname, "index.ts"), "utf8"));
const hintClass = index.statements.find(statement => isClassDeclaration(statement) && statement.name.text === "Hint");
assert.ok(hintClass && isClassDeclaration(hintClass));
const methods = hintClass.members.filter(member => ["genHTML", "genSearchHTML"].includes(getNameOfDeclaration(member)?.getText(index)))
    .map(member => member.getText(index)).join("\n");
const searchSource = readFileSync(join(__dirname, "searchRef.ts"), "utf8")
    .replace(/^import .*;\r?\n/gm, "").replace("export ", "");
const code = transpileModule(`${searchSource}\n${functions.join("\n")}\nclass Hint { ${methods} }\n({hintRef, Hint});`, {
    compilerOptions: {target: ScriptTarget.ES2020},
}).outputText;

const fixture = (pendingCreate = false, hiddenEntries: string[] = [], hideConfiguredCreate = false) => {
    const requests: Array<{params: unknown, callback: (response: unknown) => void, resolve: () => void, reject: (error: Error) => void}> = [];
    const preRefs: Array<{key: string, anchor: string, resolve: (items: IHintData[]) => void}> = [];
    const additions: Array<{hasCreate: boolean, count: number, items: IHintData[]}> = [];
    const search = {value: "", select() {}, addEventListener() {}};
    const element = {lastElementChild: {innerHTML: ""}, style: {left: "0", right: "0"},
        classList: {add() {}, remove() {}}, querySelector: (selector: string) => selector.startsWith("input") ? search : null};
    const block = {getAttribute: () => "block"};
    let generation = 0;
    let hidden = false;
    const rendered: IHintData[][] = [];
    const api = runInNewContext(code, {
        window: {siyuan: {config: {editor: {}}, languages: {emptyContent: "Empty", ref: "Reference"}}},
        Constants: {ZWSP: "\u200b", CUSTOM_SY_AV_STATIC_TEXT: "custom-sy-av-s-text-"},
        getEditorRange: () => ({startContainer: block}), hasClosestBlock: () => block,
        getAVBindingCandidateSubtype,
        getPreRefHints: (key: string, _editor: IProtyle, _notes: IHintData[], anchor: string) =>
            new Promise<IHintData[]>(resolve => preRefs.push({key, anchor, resolve})),
        appendPreRefSearchItems: (_editor: IProtyle, _list: Element, items: IHintData[], hasCreate: boolean, count: number) =>
            additions.push({hasCreate, count, items}),
        getSelectionPosition: () => ({left: 0, top: 0}),
        isEncryptedBox: () => false, getDailyNoteHints: async (): Promise<IHintData[]> => [],
        getConfiguredEntryVisibility: (path: string) => !hiddenEntries.includes(path),
        Lute: {Caret: "caret", UnEscapeHTMLStr: (text: string) => text},
        getIconByType: () => "iconFile", unicode2Emoji: () => "icon",
        stripSearchMark: (value: string) => value, escapeSearchHighlight: (value: string) => value,
        escapeHtml: (value: string) => value,
        setPosition() {}, getAVBindingCell: (): null => null, isAbnormalItem: () => false,
        fetchPost: (_url: string, params: unknown, callback: (response: unknown) => void) =>
            new Promise<void>((resolve, reject) => requests.push({params, callback, resolve, reject})),
    });
    const hint = new api.Hint();
    Object.assign(hint, {
        element, splitChar: "((",
        prepareCreateTarget: () => {
            const current = ++generation;
            return {promise: pendingCreate ? new Promise(() => {}) : Promise.resolve(hideConfiguredCreate),
                isCurrent: () => current === generation && !hidden};
        },
        genLoading() { hidden = false; element.lastElementChild.innerHTML = "loading"; },
        cancelLoadingAnimation() {}, destroyEmojiPanel() {}, bindUploadEvent() {},
        getMobileSelectionBounds: () => ({top: 0, bottom: 0}), setMobilePosition() {},
        getHTMLByData: () => "results",
        genHTML(data: IHintData[], protyle: IProtyle, hide: boolean, source: string, searchQuery?: string) {
            rendered.push(data);
            hidden = data.length === 0;
            element.lastElementChild.innerHTML = hidden ? "hidden" : "results";
            if ((source === "av" || source === "search") && !hidden) {
                api.Hint.prototype.genHTML.call(hint, data, protyle, hide, source, searchQuery);
            }
        },
    });
    const protyle = {notebookId: "box", element: {clientWidth: 320}, block: {rootID: "root"},
        toolbar: {range: {startContainer: block}}, wysiwyg: {element: {}}, hint};
    return {requests, element, rendered, search, preRefs, additions,
        start(source = "hint", searchInput = false, key = "") {
            if (searchInput) {
                hint.genSearchHTML(protyle, {value: key}, block, "Original anchor", source);
            } else {
                api.hintRef(key, protyle, source);
            }
        },
        async respond(response: unknown, request = 0, callback = true) {
            if (callback) {
                requests[request].callback(response);
            }
            requests[request].resolve();
            await setImmediate();
        },
    };
};

test("selected text offers pre-references immediately without replacing the input or changing the focused block", async () => {
    const f = fixture();
    const title = "A & B";
    f.start("search", false, title);
    await f.respond({code: 0, data: {k: "A &amp; B", newDoc: true, blocks: [
        {id: "target", type: "NodeDocument", refText: "Other", name: "", ial: {}, content: "Other", hPath: "/"},
    ]}});
    assert.equal(f.search.value, title);
    assert.equal(f.preRefs[0].key, title);
    assert.equal(f.preRefs[0].anchor, title);
    assert.ok(f.rendered[0].find(item => item.focus)?.value.includes('data-id="target"'));
    const items = [{value: "pre", html: "Pre-reference"}];
    f.preRefs[0].resolve(items);
    await setImmediate();
    assert.deepEqual(f.additions, [{hasCreate: true, count: 1, items}]);
    assert.equal(f.rendered.length, 1);
});

test("changing a selection query discards late suggestions and keeps the original anchor", async () => {
    const f = fixture();
    f.start("search", false, "Original anchor");
    await f.respond({code: 0, data: {k: "Original anchor", newDoc: false, blocks: []}});
    f.start("search", true, "Other title");
    await f.respond({code: 0, data: {k: "Other title", newDoc: false, blocks: []}}, 1);
    assert.equal(f.preRefs[1].anchor, "Original anchor");
    assert.equal(f.preRefs[1].key, "Other title");
    f.preRefs[0].resolve([{value: "old", html: "Old"}]);
    f.preRefs[1].resolve([{value: "current", html: "Current"}]);
    await setImmediate();
    assert.deepEqual(f.additions.map(entry => entry.items[0].value), ["current"]);
});

test("database binding prefills the complete query even when candidates contain no highlights", async () => {
    const f = fixture(false, ["editor.ref.newFile", "editor.ref.newSubDoc", "editor.ref.newFileAtPath"]);
    const title = "A & B";
    f.start("av", false, title);
    assert.equal((f.requests[0].params as {k: string}).k, title);
    await f.respond({code: 0, data: {k: "A &amp; B", newDoc: true, blocks: []}});
    assert.equal(f.search.value, title);
});

for (const source of ["hint", "search", "av"]) {
    test(`${source} reference loading ends on empty, invalid, rejected and discarded responses`, async () => {
        for (const searchInput of source === "hint" ? [false] : [false, true]) {
            for (const response of ["", undefined, {code: -1, data: null}, {code: 0, data: {reqId: 1}},
                {code: 0, data: {blocks: "invalid"}}, new Error("network")]) {
                const f = fixture(true);
                f.start(source, searchInput);
                if (response instanceof Error) {
                    f.requests[0].reject(response);
                    await setImmediate();
                } else {
                    await f.respond(response, 0, response !== undefined);
                }
                assert.equal(f.element.lastElementChild.innerHTML, "hidden");
            }
        }
    });

    test(`${source} reference search accepts empty candidates and ignores obsolete failures`, async () => {
        for (const searchInput of source === "hint" ? [false] : [false, true]) {
            const emptyCandidates: Array<null[] | null> = [[], null, [null]];
            for (const blocks of emptyCandidates) {
                const f = fixture();
                f.start(source, searchInput);
                await f.respond({code: 0, data: {k: "", newDoc: false, blocks}});
                assert.equal(f.element.lastElementChild.innerHTML.includes("loading"), false);
                assert.notEqual(f.element.lastElementChild.innerHTML, "hidden");
            }
            const f = fixture();
            f.start(source, searchInput);
            f.start(source, searchInput);
            await f.respond({code: 0, data: {k: "", newDoc: false, blocks: []}}, 1);
            const current = f.element.lastElementChild.innerHTML;
            await f.respond("", 0);
            assert.equal(f.element.lastElementChild.innerHTML, current);
        }
    });
}

test("database binding candidates derive their reference subtype from the static anchor text", async () => {
    const blocks = [
        {id: "static", type: "NodeParagraph", refText: "Static", name: "", content: "Static", hPath: "/",
            ial: {"custom-sy-av-s-text-block": "Anchor"}},
        {id: "dynamic", type: "NodeParagraph", refText: "Dynamic", name: "", content: "Dynamic", hPath: "/", ial: {}},
    ];
    for (const searchInput of [false, true]) {
        const f = fixture();
        f.start("av", searchInput);
        await f.respond({code: 0, data: {k: "", newDoc: false, blocks}});
        const values: string[] = searchInput ?
            Array.from(f.element.lastElementChild.innerHTML.matchAll(/data-value="([^"]*)"/g), match => decodeURIComponent(match[1])) :
            (f.rendered.at(-1) || []).map(item => item.value);
        assert.match(values.find(value => value.includes('data-id="static"')) || "", /data-subtype="s"/,
            "the static anchor text marks the bound reference as static");
        assert.ok(values.find(value => value.includes('data-id="static"'))?.includes("Anchor"));
        assert.match(values.find(value => value.includes('data-id="dynamic"')) || "", /data-subtype="d"/,
            "a block without static anchor text keeps the kernel default dynamic reference");
    }
});

test("a failing reference request can be followed by a successful query without resetting the editor", async () => {
    const f = fixture();
    f.start();
    await f.respond("");
    f.start();
    await f.respond({code: 0, data: {k: "", newDoc: false, blocks: [{id: "target", type: "NodeDocument",
        refText: "Target", name: "", ial: {}, content: "Target", hPath: "/"}]}}, 1);
    assert.equal(f.element.lastElementChild.innerHTML, "results");
    assert.match(f.rendered.at(-1)[0].value, /data-id="target" data-subtype="d"/);
});

for (const source of ["hint", "search", "av"]) {
    test(`${source} reference creation respects independent visibility and retains existing result focus`, async () => {
        for (const searchInput of source === "hint" ? [false] : [false, true]) {
            for (const hideConfigured of [false, true]) {
                for (const visibility of Array.from({length: 8}, (_, mask) => ({
                    showNewFile: Boolean(mask & 1), showSubDoc: Boolean(mask & 2), showAtPath: Boolean(mask & 4),
                }))) {
                    const {showNewFile, showSubDoc, showAtPath} = visibility;
                    for (const hasResult of [false, true]) {
                        const hiddenEntries = [!showNewFile && "editor.ref.newFile", !showSubDoc && "editor.ref.newSubDoc",
                            !showAtPath && "editor.ref.newFileAtPath"]
                            .filter((path): path is string => Boolean(path));
                        const f = fixture(false, hiddenEntries, hideConfigured);
                        f.start(source, searchInput);
                        await f.respond({code: 0, data: {k: "Title", newDoc: true, blocks: hasResult ? [
                            {id: "target", type: "NodeDocument", refText: "Target", name: "", ial: {}, content: "Target", hPath: "/"},
                        ] : []}});
                        const expected = [!hideConfigured && showNewFile && "newFile", showSubDoc && "newSubDoc", showAtPath && "newFileAtPath"]
                            .filter(Boolean).map(command => "((" + command + " ");
                        if (searchInput) {
                            const buttons = Array.from(f.element.lastElementChild.innerHTML.matchAll(/class="([^"]*)" data-value="([^"]*)"/g),
                                match => ({focused: match[1].includes("b3-list-item--focus"), value: decodeURIComponent(match[2])}));
                            assert.deepEqual(buttons.filter(item => item.value.startsWith("((")).map(item => item.value.split('"')[0]), expected);
                            const focused = buttons.filter(item => item.focused);
                            assert.equal(focused.length, hasResult || expected.length ? 1 : 0);
                            if (hasResult) {
                                assert.match(focused[0].value, /data-id="target"/);
                            } else if (expected.length) {
                                assert.ok(focused[0].value.startsWith(expected[0]));
                            } else {
                                assert.match(f.element.lastElementChild.innerHTML, /Empty/);
                            }
                        } else {
                            const data = f.rendered.at(-1);
                            assert.ok(data);
                            assert.deepEqual(Array.from(data.filter(item => item.value.startsWith("((")), item => item.value.split('"')[0]), expected);
                            if (hasResult) {
                                const result = data.find(item => item.value.includes('data-id="target"'));
                                assert.ok(result);
                                assert.equal(result.focus === true, expected.length > 0);
                            } else if (expected.length === 0) {
                                assert.equal(data.length, 1);
                                assert.equal(data[0].value, "");
                            }
                        }
                    }
                }
            }
        }
    });
}
