import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {canReferenceDailyNoteNotebook} from "../../util/dailyNote";
import {escapeHtmlTextAndAttr} from "../../util/escape";

const code = transpileModule(readFileSync(join(__dirname, "preBlockRef.ts"), "utf8"), {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2020},
}).outputText;

type Target = {notebook: string, kind: string, title?: string, date?: string};

const fixture = () => {
    const calls: string[] = [];
    const options = {mobile: false, requests: 0, busy: 0, related: "", visible: true, candidates: [] as string[], code: 0, sources: [{}, {}]};
    const siyuan = {languages: {dailyNote: "Daily Note", preBlockRef: "Pre-ref", preRefCount: "Existing pre-references: ${x}"}, config: {readonly: false},
        notebooks: ["source", "target", "secret", "closed"].map(id => ({id, name: id + "<", closed: id === "closed"}))};
    const mocks: Record<string, unknown> = {
        "../../config/entryVisibility/runtime": {getConfiguredEntryVisibility: () => options.visible},
        "../../util/functions": {isMobile: () => options.mobile},
        "../../util/pathName": {isEncryptedBox: (id: string) => id === "secret"},
        "../../util/dailyNote": {canReferenceDailyNoteNotebook},
        "../../util/escape": {escapeHtmlTextAndAttr},
        "../../util/fetch": {fetchSyncPost: async (path: string, request: {target: Target, hints: {additional: Target[], related: boolean}}) => {
            assert.equal(path, "/api/block/getPreBlockRef");
            options.requests++;
            if (options.busy > 0) {
                options.busy--;
                return {code: -1};
            }
            if (!request.hints) {
                return {code: options.code, data: {candidates: options.candidates.map(id => ({id, title: request.target.title, path: "/" + id + "/A"}))}};
            }
            const hints = [request.target, ...request.hints.additional].map(t => {
                calls.push(t.notebook);
                return {notebook: t.notebook, kind: t.kind, value: t.title || t.date, count: options.sources.length,
                    matches: options.candidates.length, uniqueID: options.candidates[0]};
            });
            if (request.hints.related && options.related) hints.push({...hints[0], notebook: "target", value: options.related});
            return {code: options.code, data: {hints}};
        }},
    };
    const exports: Record<string, unknown> = {};
    runInNewContext(code, {exports, window: {siyuan, setTimeout}, require: (path: string) => mocks[path]});
    const protyle = {notebookId: "source", block: {rootID: "current"}, options: {}, disabled: false};
    return {calls, options, protyle, methods: exports as {
        renderPreRefCounts: (editor: typeof protyle & {wysiwyg: {element: unknown}}, roots: unknown[]) => Promise<void>,
        getPreRefHints: (key: string, editor: typeof protyle, daily?: {value: string}[], anchor?: string) => Promise<IHintData[]>,
        getPreRefCloseItems: (editor: typeof protyle, key: string) => Promise<IHintData[]>,
        registerPreRefPanel: (box: string, close: () => void) => () => void,
        closePreRefPanels: (box: string) => void,
    }};
};

test("pre-references preserve literal targets and anchor text, including a separate absolute diary date", async () => {
    const {calls, methods, protyle} = fixture();
    const rows = await methods.getPreRefHints(' A/B & "<" ', protyle, [{value: "daily-note:2031-08-09:target"}], "X < Y");
    assert.equal(rows.length, 2);
    assert.match(rows[0].value, /data-target="A\/B &amp; &quot;&lt;&quot;"/);
    assert.match(rows[0].value, /data-subtype="s">X &lt; Y/);
    assert.match(rows[1].value, /data-target="2031-08-09" data-kind="dailyNote"/);
    assert.deepEqual(calls, ["source", "target"]);
});

test("manual bracket completion preserves self references and offers paths instead of guessing between titles", async () => {
    const {methods, options, protyle} = fixture();
    const close = () => methods.getPreRefCloseItems(protyle, " A & B ");
    for (const ids of [[], ["current"]]) {
        options.candidates = ids;
        const rows = await close();
        assert.equal(rows.length, 1);
        assert.match(rows[0].value, /data-type="pre-block-ref" data-notebook="source" data-target="A &amp; B"/);
    }
    options.candidates = ["other"];
    assert.match((await close())[0].value, /data-type="block-ref" data-id="other"/);
    options.candidates = ["current", "other"];
    const ambiguous = await close();
    assert.equal(ambiguous.length, 2);
    assert.match(ambiguous[0].html, /\/other\/A/);
    assert.match(ambiguous[1].value, /pre-block-ref/);
    options.candidates = ["first", "second"];
    assert.equal((await close()).length, 3);
    options.code = -1;
    assert.equal((await close()).length, 0);
});

test("only mobile preloads counts for sheet height and retries once when the index is busy", async () => {
    const {methods, options, protyle} = fixture();
    const dataset: Record<string, string> = {notebook: "source", target: "Budget"};
    const span = {dataset, closest: (): null => null};
    const element = {isConnected: true, contains: (node: unknown) => node === span, querySelectorAll: () => [span]};
    const render = () => methods.renderPreRefCounts({...protyle, wysiwyg: {element}}, [element]);
    await render();
    assert.equal(options.requests, 0);
    options.mobile = true;
    options.busy = 1;
    options.candidates = ["a", "b", "c"];
    await render();
    assert.equal(options.requests, 2);
    assert.equal(dataset.preRefCount, "2");
    options.sources.pop();
    await render();
    assert.equal(dataset.preRefCount, undefined);
    options.busy = 3;
    await render();
    assert.equal(options.busy, 1);
});

test("pre-reference counts appear only for existing sources and explain the number on hover", async () => {
    const {methods, options, protyle} = fixture();
    for (const count of [0, 1, 12]) {
        options.sources = Array.from({length: count}, () => ({}));
        const rows = await methods.getPreRefHints("Tomorrow", protyle, [{value: "daily-note:2031-08-09:source"}]);
        assert.equal(rows.length, 2);
        for (const row of rows) {
            if (count) {
                assert.match(row.html, /class="counter b3-tooltips b3-tooltips__w"/);
                assert.ok(row.html.includes(`aria-label="Existing pre-references: ${count}">${count}</span>`));
            } else {
                assert.doesNotMatch(row.html, /counter|b3-menu__accelerator|>0<\/span>/);
            }
        }
    }
});

test("one compact query keeps the typed title, daily note and existing keyword group in their own notebooks", async () => {
    const {methods, options, protyle} = fixture();
    options.related = "Opportunity cost";
    const rows = await methods.getPreRefHints("Opp", protyle, [{value: "daily-note:2031-08-09:target"}]);
    assert.equal(options.requests, 1);
    assert.equal(rows.length, 3);
    assert.match(rows[0].value, /data-target="Opp"/);
    assert.match(rows[2].value, /data-notebook="target" data-target="Opportunity cost"/);
    assert.match(rows[2].html, /Existing pre-references: 2/);
});

test("a date used as a title and as a daily note shares the action label but keeps distinct targets", async () => {
    const {methods, protyle} = fixture();
    const date = "2031-08-09";
    const rows = await methods.getPreRefHints(date, protyle, [{value: `daily-note:${date}:source`}]);
    assert.equal(rows.length, 2);
    for (const row of rows) {
        assert.ok(row.html.includes(`Pre-ref <mark>${date}</mark>`));
        assert.ok(row.html.includes("source&lt;"));
    }
    assert.match(rows[0].html, /#iconPreRef/);
    assert.doesNotMatch(rows[0].html, /Daily Note/);
    assert.doesNotMatch(rows[0].value, /data-kind=/);
    assert.match(rows[1].html, /#iconCalendar/);
    assert.match(rows[1].html, /b3-list-item__meta.*Daily Note/);
    assert.match(rows[1].value, /data-kind="dailyNote"/);
});

test("pre-reference hints keep self and ambiguous matches, suppress unique external matches and unavailable indexes", async () => {
    const {options, methods, protyle, calls} = fixture();
    for (const ids of [[], ["current"], ["current", "other"], ["other"]]) {
        options.candidates = ids;
        const rows = await methods.getPreRefHints("Example", protyle);
        assert.equal(rows.length, ids.length === 1 && ids[0] === "other" ? 0 : 1);
    }
    options.code = -1;
    options.candidates = [];
    assert.equal((await methods.getPreRefHints("Example", protyle)).length, 0);
    options.visible = false;
    await methods.getPreRefHints("Example", protyle);
    options.visible = true;
    protyle.disabled = true;
    await methods.getPreRefHints("Example", protyle);
    assert.equal(calls.length, 5);
});

test("pre-reference lookups do not cross notebook encryption boundaries and locking clears the matching panel", async () => {
    const {methods, calls, protyle} = fixture();
    await methods.getPreRefHints("Title", protyle, [{value: "daily-note:2031-08-09:secret"}]);
    protyle.notebookId = "secret";
    await methods.getPreRefHints("Title", protyle, [{value: "daily-note:2031-08-09:target"}]);
    assert.deepEqual(calls, ["source", "secret"]);
    const closed: string[] = [];
    methods.registerPreRefPanel("source", () => closed.push("source"));
    const unregister = methods.registerPreRefPanel("secret", () => closed.push("secret"));
    methods.closePreRefPanels("secret");
    unregister();
    methods.closePreRefPanels("secret");
    assert.deepEqual(closed, ["secret"]);
});
