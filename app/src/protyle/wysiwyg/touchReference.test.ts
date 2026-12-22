import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {loadModule} from "../../testSupport/loadModule";

const fixture = (options: {reference?: string, uri?: any, selection?: string, root?: boolean, hidden?: boolean} = {}) => {
    const calls: string[] = [];
    let opened: any;
    const dependencies = {
        Constants: {CB_GET_HL: "highlight"},
        openFileById: (value: any) => { calls.push("open"); opened = value; },
        pushBackByClick: () => calls.push("record"),
        saveBackScroll: () => calls.push("save"),
        hideElements: () => calls.push("hide"),
        processSiYuanUri: () => calls.push("uri"),
        checkReferenceFold: (_id: string, callback: any) => callback(options.hidden ?? true,
            [options.hidden === false ? "context" : "all"], options.root),
        parseSiYuanUriInfo: () => options.uri,
        hasClosestByAttribute: (_target: any, _name: string, type: string) => type === "block-ref" ?
            options.reference && {getAttribute: () => options.reference} : {getAttribute: () => "siyuan://blocks/target"},
    };
    const exports = loadModule<any>("src/protyle/wysiwyg/touchReference.ts", {
        require: () => dependencies,
        window: {getSelection: () => ({toString: () => options.selection || ""})},
    }, ScriptTarget.ES2021);
    const result = exports.openTouchReference({app: "app"}, {}, {x: 10, y: 20});
    return {result, calls, opened};
};

test("touch references and internal links save the source before opening a folded target", () => {
    for (const options of [{reference: "target"}, {uri: {id: "target"}}]) {
        const f = fixture(options);
        assert.equal(f.result, true);
        assert.deepEqual(f.calls, ["record", "save", "hide", "open"]);
        assert.equal(f.opened.id, "target");
        assert.equal(f.opened.zoomIn, true);
        assert.equal(f.opened.scrollPosition, "start");
        assert.deepEqual(Array.from(f.opened.action), ["all", "highlight"]);
    }
});

test("document links and attribute-view links retain their navigation behavior", () => {
    const root = fixture({uri: {id: "target"}, root: true});
    assert.deepEqual(Array.from(root.opened.action), ["all"]);
    const av = fixture({uri: {id: "target", avItemID: "row"}});
    assert.deepEqual(av.calls, ["record", "save", "hide", "uri"]);
});

test("touch references retain context for visible folded targets", () => {
    for (const options of [{reference: "target"}, {uri: {id: "target"}}]) {
        const f = fixture({...options, hidden: false});
        assert.equal(f.opened.zoomIn, false);
        assert.deepEqual(Array.from(f.opened.action), ["context", "highlight"]);
    }
});

test("text selection, ordinary text and external or invalid links do not navigate", () => {
    for (const options of [{selection: "selected", reference: "target"}, {}, {uri: null}]) {
        const f = fixture(options);
        assert.equal(f.result, false);
        assert.deepEqual(f.calls, []);
    }
});

test("touching a virtual reference opens a target only when the lookup returns one", () => {
    const source = readFileSync("src/protyle/wysiwyg/index.ts", "utf8");
    const start = source.indexOf("const virtualRefElement = ");
    const end = source.indexOf("/// #endif", start);
    assert.ok(start >= 0 && end > start);
    const code = transpileModule(`(function(event) {${source.slice(start, end)}})`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const opened: string[] = [];
    for (const response of [
        {code: 0, data: {refDefs: []}},
        {code: -1, data: null},
        {code: 0, data: {refDefs: [{refID: "visible-target"}]}},
    ]) {
        const click = runInNewContext(code, {
            hasClosestByAttribute: () => ({textContent: "Topic"}),
            range: {toString: () => ""},
            isEncryptedBox: () => false,
            protyle: {app: {}},
            fetchPost: (_url: string, _request: object, callback: (value: typeof response) => void) => callback(response),
            checkReferenceFold: (_id: string, callback: (zoomIn: boolean) => void) => callback(false),
            mobileBlur: false,
            activeBlur: () => {},
            openMobileFileById: (_app: object, id: string) => opened.push(id),
            Constants: {},
        });
        click({stopPropagation: () => {}, preventDefault: () => {}});
        assert.deepEqual(opened, response.data?.refDefs.length ? ["visible-target"] : []);
    }
});
