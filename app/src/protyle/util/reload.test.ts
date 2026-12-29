import * as assert from "node:assert/strict";
import {test} from "node:test";
import {ScriptTarget} from "../../testSupport/typescript.mjs";
import {loadModule} from "../../testSupport/loadModule";

const loadReload = () => {
    let doc: {cb: (keys: string[]) => void, onRenderError: () => void, afterAVRender: () => Promise<void>,
        isValid: () => boolean, beforeAVRender: () => void, scrollAttr: {scrollTop: number}};
    let finishBacklink: () => void;
    const backlink = new Promise<void>(resolve => finishBacklink = resolve);
    let finishScroll: () => void;
    const scroll = new Promise<void>(resolve => finishScroll = resolve);
    const noop = () => {};
    const requests: {url: string, keyword: string}[] = [];
    const panel = {
        querySelectorAll: () => [{value: "links"}, {textContent: "database"}, {value: "mentions"}],
        querySelector: (selector: string) => {
            if (selector === ":scope > .backlinkList__header > input") return {value: "links"};
            if (selector === ":scope > .backlinkMList__header > input") return {value: "mentions"};
            return null;
        },
    };
    const defaults = new Proxy({}, {get: () => noop});
    const selection = {rangeCount: 1, getRangeAt: () => ({commonAncestorContainer: {}, startOffset: offset})};
    let offset = 0;
    class Editable {
        isContentEditable = true;
        contains = () => true;
        focusOptions?: FocusOptions;
        focus(options: FocusOptions) {
            this.focusOptions = options;
        }
    }
    const initial = new Editable();
    const updated = new Editable();
    const ownerDocument = {activeElement: initial as object, body: {}, getSelection: () => selection};
    const block = {getAttribute: () => "block", closest: (): null => null, editable: initial};
    const updatedBlock = {...block, editable: updated};
    let restored: {target: Editable; start: number; end: number};
    let restoredTop: number;
    const exports = loadModule<typeof import("./reload")>(
        "src/protyle/util/reload.ts", {console,
        HTMLElement: Editable,
        CSS: {escape: (id: string) => id},
        window: {siyuan: {config: {editor: {spellcheck: false}}}},
        require: (name: string) => {
            if (name === "./reloadState") return {shouldReloadProtyle: () => true};
            if (name === "../scroll/saveScroll") return {saveScroll: () => ({scrollTop: 0}), getDocByScroll: (options: typeof doc) => doc = options};
            if (name === "./reloadScroll") return {preserveReloadScroll: () => ({cancel: noop, isValid: () => true,
                beforeAVRender: noop, setScrollTop: (top: number) => restoredTop = top, afterAVRender: () => scroll})};
            if (name === "./hasClosest") return {hasClosestByClassName: () => panel,
                hasClosestBlock: () => block};
            if (name === "../wysiwyg/getBlock") return {getContenteditableElement: (item: typeof block) => item?.editable};
            if (name === "./selectionOffsets") return {
                getSelectionOffset: () => ({start: offset, end: offset}),
                createRangeByOffsets: (target: Editable, start: number, end: number) => ({target, start, end}),
                focusByRange: (range: typeof restored) => restored = range,
            };
            if (name === "../wysiwyg/renderBacklink") return {renderBacklink: () => backlink};
            if (name === "../../util/fetch") return {fetchPost: (url: string, data: {keyword: string}, callback: (response: unknown) => void) => {
                requests.push({url, keyword: data.keyword});
                callback({code: 0, data: {revision: "new", backlinks: [], backmentions: [], keywords: []}});
                return Promise.resolve();
            }};
            return defaults;
        },
    }, ScriptTarget.ES2021);
    const element = {classList: {add: noop, remove: noop}, getAttribute: () => "", setAttribute: noop,
        ownerDocument, contains: () => true, querySelectorAll: () => [updatedBlock]};
    const protyle = {
        wysiwyg: {element}, element, options: {}, lute: new Proxy({}, {get: () => noop}),
        contentElement: {scrollTop: 0}, block: {rootID: "root"},
        preview: {element: {classList: {contains: () => true}}},
    } as unknown as IProtyle;
    return {...exports, protyle, requests, panel, getDoc: () => doc, finishBacklink: () => finishBacklink(), finishScroll: () => finishScroll(),
        ownerDocument, updated, setOffset: (value: number) => offset = value, restored: () => restored,
        restoredTop: () => restoredTop};
};

test("sync reload waits beyond document insertion for database rendering and scroll restoration", async () => {
    const reload = loadReload();
    let done = false;
    const pending = reload.reloadProtyleAndWait(reload.protyle).then(() => done = true);
    await Promise.resolve();
    assert.equal(done, false);
    reload.getDoc().cb([]);
    await Promise.resolve();
    assert.equal(done, false, "inserting document HTML does not finish database rendering");
    const restoringScroll = reload.getDoc().afterAVRender();
    await Promise.resolve();
    assert.equal(done, false, "database rendering does not finish scroll restoration");
    reload.finishScroll();
    await restoringScroll;
    await pending;
    const failed = reload.reloadProtyleAndWait(reload.protyle);
    reload.getDoc().onRenderError();
    await assert.rejects(failed, /Could not refresh/);
});

test("invalidated document renders report failure instead of leaving sync reload pending", () => {
    const exports = loadModule<Pick<typeof import("./onGet"), "onGet">>("src/protyle/util/onGet.ts",
        {require: () => ({})}, ScriptTarget.ES2021);
    let failures = 0;
    exports.onGet({protyle: {} as IProtyle, data: {} as IWebSocketData,
        isValid: () => false, onAVRenderError: () => failures++});
    assert.equal(failures, 1);
});

test("sync reload waits for editable backlink database rendering", async () => {
    const reload = loadReload();
    reload.protyle.options.backlinkData = [];
    let done = false;
    const pending = reload.reloadProtyleAndWait(reload.protyle).then(() => done = true);
    await Promise.resolve();
    assert.equal(done, false);
    reload.finishBacklink();
    await pending;
});

test("backlink reload ignores database search fields between the two panel headers", () => {
    const {protyle, requests, panel, reloadProtyle} = loadReload();
    protyle.options.backlinkData = [];
    reloadProtyle(protyle, false);
    protyle.element.getAttribute = name => name === "data-ismention" ? "true" : "";
    reloadProtyle(protyle, false);
    panel.querySelector = () => null;
    reloadProtyle(protyle, false);
    assert.deepEqual(requests, [
        {url: "/api/ref/getBacklinkDoc", keyword: "links"},
        {url: "/api/ref/getBackmentionDoc", keyword: "mentions"},
        {url: "/api/ref/getBackmentionDoc", keyword: ""},
    ]);
});

test("sync reload waits for preview callbacks instead of its scheduled render call", async () => {
    const reload = loadReload();
    let complete: () => void;
    reload.protyle.preview.element.classList.contains = () => false;
    reload.protyle.preview.render = (_protyle, callback) => complete = callback;
    let done = false;
    const pending = reload.reloadProtyleAndWait(reload.protyle).then(() => done = true);
    await Promise.resolve();
    assert.equal(done, false);
    complete();
    await pending;
});

test("pushed reload captures the latest editor selection and scroll position before rendering", () => {
    const reload = loadReload();
    let canApply = false;
    reload.reloadProtyle(reload.protyle, false, undefined, undefined, undefined, () => canApply);
    const doc = reload.getDoc();
    assert.equal(doc.isValid(), false);
    canApply = true;
    reload.protyle.contentElement.scrollTop = 260;
    reload.setOffset(7);
    assert.equal(doc.isValid(), true);
    assert.equal(doc.scrollAttr.scrollTop, 260);
    assert.equal(reload.restoredTop(), 260);
    reload.ownerDocument.activeElement = reload.ownerDocument.body;
    doc.beforeAVRender();
    canApply = false;
    assert.equal(doc.isValid(), true, "input during database rendering does not invalidate an applied response");
    doc.cb([]);
    assert.equal(reload.restored().target, reload.updated);
    assert.equal(reload.updated.focusOptions?.preventScroll, true);
    assert.equal(reload.restored().start, 7);
    assert.equal(reload.restored().end, 7);
});

test("pushed reload does not move focus from another control", () => {
    const reload = loadReload();
    reload.reloadProtyle(reload.protyle, false, undefined, undefined, undefined, () => true);
    const doc = reload.getDoc();
    assert.equal(doc.isValid(), true);
    reload.ownerDocument.activeElement = {};
    doc.beforeAVRender();
    doc.cb([]);
    assert.equal(reload.restored(), undefined);
});
