import {test} from "node:test";
import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {browserSources, canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {createFlashcardReviewTabData, resolveFlashcardOpenMode} from "./flashcardOpenMode";
import {flashcardV2DocumentTreeQuery, flashcardV2LocationQuery} from "./flashcardV2Query";

const compile = (source: string) => transpileModule(source, {
    compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
}).outputText;
const routeSource = readFileSync("src/card/openFlashcardReviewTab.ts", "utf8");
const route = compile(routeSource.slice(routeSource.indexOf("export const openFlashcardReviewTab =")));
const flush = () => new Promise(resolve => setImmediate(resolve));

test("scoped review options and statistics use the selected notebook or document tree", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("export const openFlashcardV2NotebookReviewOptions");
    const scope = compile(source.slice(start, source.indexOf("export const openFlashcardV2ReviewPicker", start)));
    const exports: Record<string, (...args: unknown[]) => unknown> = {};
    const app = {};
    const calls: unknown[][] = [];
    runInNewContext(scope, {
        exports, window: {siyuan: {languages: {flashcardReviewDocumentTree: "Document tree", flashcardReviewDocument: "Current document",
            flashcardIncludeChildDocuments: "Include children"}}},
        ensureFlashcardV2: (action: () => void) => action(),
        fetchPost: (_path: string, _payload: object, callback: (response: object) => void) =>
            callback({data: {notebook: "box", path: "/parent/doc.sy"}}),
        flashcardV2DocumentTreeQuery, flashcardV2LocationQuery,
        openFlashcardV2ReviewSetSession: (...args: unknown[]) => calls.push(args),
        openFlashcardV2Statistics: (...args: unknown[]) => calls.push(args),
    });
    exports.openFlashcardV2NotebookReviewOptions(app, "box", "Notebook");
    exports.openFlashcardV2DocumentTree(app, "doc", "review");
    exports.openFlashcardV2DocumentTree(app, "doc", "statistics");
    const treeQuery = flashcardV2DocumentTreeQuery("doc", "box", "/parent/doc.sy");
    assert.deepEqual(structuredClone(calls), [
        [app, "", "Notebook", "normal", flashcardV2LocationQuery("notebookID", "box"), undefined, true],
        [app, "", "Document tree", "normal", treeQuery,
            {name: "Current document", label: "Include children", query: flashcardV2LocationQuery("rootID", "doc")}, true],
        ["", treeQuery],
    ]);
});

test("document tree custom review remembers the confirmed mode and its order and sends only the active order", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const result = await runBrowserCase(async sources => {
        const settings: Record<string, string> = {documentReinforcementOrder: "random"};
        const writes: string[][] = [];
        const requests: unknown[] = [];
        const views: string[][] = [];
        Object.assign(window, {siyuan: {dialogs: [], languages: {}, config: {flashcard: settings}}});
        class Dialog {
            element = document.createElement("div");
            constructor(private options: {content: string; destroyCallback: () => void}) {
                this.element.innerHTML = options.content;
                document.body.append(this.element);
            }
            destroy() {
                this.element.remove();
                this.options.destroyCallback();
            }
        }
        const modules: Record<string, unknown> = {
            "../dialog": {Dialog}, "../util/functions": {isMobile: () => false},
            "../config/tabs/flashcardRuntime": {flashcardConfigApi: {patch: async (key: string, value: string) => {
                writes.push([key, value]);
                settings[key] = value;
            }}},
        };
        const load = (program: string) => {
            const exports = {};
            new Function("exports", "require", program)(exports, (name: string) => modules[name]);
            return exports;
        };
        modules["./flashcardV2ReviewOptions"] = load(sources.options);
        const {openFlashcardV2ReviewConfig} = load(sources.config) as typeof import("./flashcardV2ReviewConfig");
        const session = {} as typeof import("./flashcardV2Session");
        new Function("exports", "fetchPost", sources.session)(session, async (path: string, body: {
            reviewMode: string; normalOrder?: string; reinforcementOrder?: string; query?: object; reinforcementLimit?: number;
        }) => {
            requests.push([path, body.reviewMode, body.normalOrder, body.reinforcementOrder, body.query, body.reinforcementLimit]);
        });
        const open = (tree = true) => {
            openFlashcardV2ReviewConfig("Review", "normal", options =>
                session.openFlashcardV2ReviewSession(undefined, "", "Tree", options),
            {label: "Children", query: {version: 1, root: {operator: "matchAll"}}}, tree ? "documentTree" : undefined);
        };
        const field = (type: string) => document.querySelector<HTMLSelectElement>(`[data-type="${type}"]`);
        const change = (type: string, value: string) => {
            field(type).value = value;
            field(type).dispatchEvent(new Event("change"));
        };
        const snapshot = () => views.push([field("reviewMode").value, field("order").value,
            field("orderField").classList.contains("fn__none") ? "hidden" : "shown"]);
        const close = async (confirm: boolean) => {
            document.querySelectorAll<HTMLButtonElement>(".b3-dialog__action button")[confirm ? 1 : 0].click();
            await Promise.resolve();
        };
        open();
        snapshot();
        change("order", "difficulty");
        change("reviewMode", "reinforcement");
        snapshot();
        change("order", "due");
        change("reviewMode", "normal");
        snapshot();
        field("include-descendants").click();
        await close(true);
        open();
        snapshot();
        change("reviewMode", "reinforcement");
        snapshot();
        change("order", "lapses");
        await close(true);
        open();
        snapshot();
        change("reviewMode", "normal");
        change("order", "due");
        await close(false);
        open(false);
        snapshot();
        await close(false);
        open();
        snapshot();
        change("reviewMode", "normal");
        change("order", "selected");
        await close(true);
        open(false);
        snapshot();
        change("reviewMode", "reinforcement");
        snapshot();
        await close(false);
        return JSON.stringify({views, writes, requests});
    }, {
        ...browserSources({options: "src/card/flashcardV2ReviewOptions.ts", config: "src/card/flashcardV2ReviewConfig.ts"}),
        session: compile(`let flashcardV2ReviewOpening = false;
            const withFlashcardLoading = request => request;
            const openFlashcardReviewTab = () => false, isMobile = () => false, genUUID = () => "session", flashcardV2ReviewDay = () => ({});
            ${source.slice(source.indexOf("export const openFlashcardV2ReviewSession ="))}`),
    }, "", {show: false, width: 360});
    const path = "/api/flashcard/startSession";
    assert.deepEqual(JSON.parse(result), {
        views: [["normal", "selected", "shown"], ["reinforcement", "random", "shown"], ["normal", "difficulty", "shown"],
            ["normal", "difficulty", "shown"], ["reinforcement", "random", "shown"], ["reinforcement", "lapses", "shown"],
            ["normal", "selected", "hidden"], ["reinforcement", "lapses", "shown"],
            ["normal", "selected", "hidden"], ["reinforcement", "selected", "shown"]],
        writes: [["documentNormalOrder", "difficulty"], ["documentReviewMode", "reinforcement"],
            ["documentReinforcementOrder", "lapses"], ["documentReviewMode", "normal"], ["documentNormalOrder", "default"]],
        requests: [[path, "normal", "difficulty", null, {version: 1, root: {operator: "matchAll"}}, null],
            [path, "reinforcement", null, "lapses", null, 500], [path, "normal", null, null, null, null]],
    });
});

test("block review shortcut starts normal review directly with the same scope as the menu", async () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("export const openFlashcardV2BlockScope");
    const scope = compile(source.slice(start, source.indexOf("export const openFlashcardV2ReviewPicker", start)));
    const exports: Record<string, (...args: unknown[]) => unknown> = {};
    const app = {};
    const calls: unknown[][] = [];
    const dialogs: unknown[] = [];
    const blockIDs = ["heading", "folded-child"];
    const query = {blockIDs};
    let pending: Promise<void>;
    let scopeAvailable = true;
    runInNewContext(scope, {
        exports, window: {siyuan: {dialogs, languages: {flashcardReviewSubtree: "Block review", flashcardReviewBlock: "Current block",
            flashcardIncludeChildBlocks: "Include blocks"}}},
        Constants: {DIALOG_OPENCARD: "openCard"},
        ensureFlashcardV2: (action: () => Promise<void>) => { pending = action(); },
        getFlashcardV2BlockScope: async (id: string, type: string) => {
            assert.equal(id, "heading");
            assert.equal(type, "NodeHeading");
            return scopeAvailable ? blockIDs : undefined;
        },
        flashcardManagementQuery: ({blockIDs: ids}: typeof query) => ({blockIDs: ids}),
        openFlashcardV2ReviewSetSession: (...args: unknown[]) => calls.push(["menu", ...args]),
        openFlashcardV2ReviewSession: (...args: unknown[]) => calls.push(["direct", ...args.slice(0, 3), {...args[3] as object}]),
    });
    const open = async (mode: string) => {
        exports.openFlashcardV2BlockScope(app, "heading", "NodeHeading", mode);
        await pending;
    };
    await open("directReview");
    await open("review");
    dialogs.push({element: {getAttribute: (): null => null, hasAttribute: (name: string) => name === "data-flashcard-v2-review"}});
    await open("directReview");
    dialogs.length = 0;
    scopeAvailable = false;
    await open("directReview");
    assert.deepEqual(structuredClone(calls), [
        ["direct", app, "", "Block review", {reviewMode: "normal", query}],
        ["menu", app, "", "Block review", "normal", query, {name: "Current block", label: "Include blocks", query: {blockIDs: ["heading"]}}],
    ]);
});

test("configured session uses the name that matches the submitted scope", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf("const openFlashcardV2ReviewSetSession");
    const wrapper = compile(source.slice(start, source.indexOf("const flashcardV2SourceTypeLabels", start)) +
        "\nexports.open = openFlashcardV2ReviewSetSession;");
    const exports: Record<string, (...args: unknown[]) => unknown> = {};
    const calls: unknown[][] = [];
    let configure: (options: {query?: object; reviewMode: string}) => void;
    runInNewContext(wrapper, {
        exports, window: {siyuan: {languages: {flashcardCustomReview: "Custom review"}}},
        openFlashcardV2ReviewConfig: (_name: string, _mode: string, start: typeof configure) => { configure = start; },
        openFlashcardV2ReviewSession: (...args: unknown[]) => calls.push(args),
    });
    const root = flashcardV2LocationQuery("rootID", "root");
    const tree = flashcardV2DocumentTreeQuery("root", "notebook", "/root.sy");
    exports.open({}, "", "With descendants", "normal", tree, {name: "Current document", label: "Include children", query: root});
    configure({reviewMode: "normal"});
    configure({reviewMode: "reinforcement", query: root});
    assert.deepEqual(structuredClone(calls.map(call => call.slice(2))), [
        ["With descendants", {reviewMode: "normal", query: tree}],
        ["Current document", {reviewMode: "reinforcement", query: root}],
    ]);
});

test("tab and split success notify separately from serializable review options; failures do not notify", async () => {
    for (const mode of [1, 2]) {
        for (const outcome of ["tab", "inactive", "hidden", "detached", "empty", "reject"]) {
            let opened = 0;
            let errors = 0;
            let resolve: (tab: unknown) => void;
            let reject: (error: Error) => void;
            let request: {position?: string, custom: {data: unknown}};
            const exports: Record<string, (...args: unknown[]) => unknown> = {};
            runInNewContext(route, {exports, createFlashcardReviewTabData, resolveFlashcardOpenMode,
                isMobile: () => false, isBrowser: () => false,
                console: {error: () => { errors++; }},
                window: {siyuan: {config: {flashcard: {openMode: mode}}, languages: {spaceRepetition: "Review"}}},
                openFile: (value: typeof request) => {
                    request = value;
                    return new Promise((yes, no) => { resolve = yes; reject = no; });
                },
            });
            const options = {reviewMode: "normal", cardIDs: ["qa-card"]};
            assert.equal(exports.openFlashcardReviewTab({}, "qa-set", "QA", options, () => { opened++; }), true);
            assert.equal(opened, 0);
            assert.equal(request.position, mode === 2 ? "right" : undefined);
            assert.deepEqual(JSON.parse(JSON.stringify(request.custom.data)), {
                cardType: "all", id: "", title: "QA", reviewSetID: "qa-set", review: options,
            });
            if (outcome === "reject") { reject(new Error("synthetic open failure")); }
            else {
                resolve(outcome === "empty" ? undefined : {
                    headElement: {classList: {contains: (name: string) => {
                        assert.equal(name, "item--focus");
                        return outcome !== "inactive";
                    }}},
                    panelElement: {isConnected: outcome !== "detached", classList: {contains: (name: string) => {
                        assert.equal(name, "fn__none");
                        return outcome === "hidden";
                    }}},
                });
            }
            await flush();
            assert.equal(opened, outcome === "tab" ? 1 : 0);
            assert.equal(errors, outcome === "reject" ? 1 : 0);
        }
    }
});

test("dialog routing does not open a tab or notify the originating management", () => {
    const exports: Record<string, (...args: unknown[]) => unknown> = {};
    runInNewContext(route, {exports, resolveFlashcardOpenMode, isMobile: () => false, isBrowser: () => false,
        window: {siyuan: {config: {flashcard: {openMode: 0}}}},
        openFile: () => assert.fail("dialog must not open a tab"),
    });
    assert.equal(exports.openFlashcardReviewTab({}, "", "QA", {}, () => assert.fail("must not notify")), false);
});

test("successful tab opening closes only the still-connected originating management dialog", () => {
    const source = readFileSync("src/card/flashcardV2.ts", "utf8");
    const start = source.indexOf('if (type === "study")');
    const end = source.indexOf('if (type === "managementLoadMore"', start);
    const script = compile(`(() => { ${source.slice(start, end)} })();`);
    for (const state of ["active", "detached", "closing", "replaced"]) {
        let callback: () => void;
        const calls: string[] = [];
        const dialog = {element: {isConnected: state !== "detached", dataset: {
            dialogClosing: state === "closing" ? "true" : "false",
        }}, destroy: () => calls.push("destroy")};
        const owner = {dialog: state === "replaced" ? {} : dialog, view: {close: () => calls.push("close")}};
        runInNewContext(script, {type: "study", window: {siyuan: {ws: {app: {}}}}, name: "QA",
            reviewSetID: "qa-set", managementQuery: {}, selectedManagementCards: () => [{card: {id: "a"}}],
            owner, dialog,
            openFlashcardV2SubsetSession: (...args: unknown[]) => {
                assert.equal((args[4] as unknown[]).length, 1);
                callback = args[5] as () => void;
            },
        });
        assert.deepEqual(calls, []);
        callback();
        assert.deepEqual(calls, state === "active" ? ["close", "destroy"] : []);
    }
});

test("subset cancellation preserves management and confirmation passes the callback outside review options", () => {
    const source = readFileSync("src/card/flashcardV2Subset.ts", "utf8");
    const script = compile(source.slice(source.indexOf("export const openFlashcardV2SubsetSession =")));
    for (const confirm of [false, true]) {
        const handlers: Array<() => void> = [];
        let closed = 0;
        let started = 0;
        let notified = 0;
        const onTabOpened = () => { notified++; };
        const options = {reviewMode: "reinforcement", cardIDs: ["qa"], includeSuspended: true, includeBuried: false, includePaused: true};
        const controls: Record<string, unknown> = {
            scope: {value: "selected", addEventListener: () => {}},
            mode: {value: "normal", addEventListener: () => {}}, order: {value: "selected"},
            orderField: {classList: {toggle: () => {}}}, modeTip: {textContent: ""},
        };
        const exports: Record<string, (...args: unknown[]) => unknown> = {};
        runInNewContext(script, {exports, isMobile: () => false, escapeHtml: (value: string) => value,
            window: {siyuan: {languages: {flashcardStudySelection: "Selected ${count}"}}},
            Dialog: class {
                element = {querySelector: (selector: string) => controls[selector.match(/"([^"]+)"/)[1]],
                    querySelectorAll: () => [0, 1].map(index => ({addEventListener: (_event: string, fn: () => void) => {
                        handlers[index] = fn;
                    }}))};
                destroy() { closed++; }
            },
            orderFlashcardV2StudyCards: () => ["qa"],
            flashcardV2SubsetOptions: () => ({cardIDs: ["qa"]}),
            flashcardV2ReviewOptionsHTML: () => "",
            flashcardV2StudyOrderHTML: () => "",
            bindFlashcardV2ReviewOptions: () => () => ({reviewMode: "reinforcement",
                includeSuspended: true, includeBuried: false, includePaused: true}),
            openFlashcardV2ReviewSession: (...args: unknown[]) => {
                started++;
                assert.deepEqual({...args[3] as object}, options);
                assert.equal(args[4], undefined);
                assert.equal(args[5], onTabOpened);
            },
        });
        exports.openFlashcardV2SubsetSession({}, "QA", "", undefined, [{card: {id: "qa"}}], onTabOpened);
        handlers[confirm ? 1 : 0]();
        assert.equal(closed, 1);
        assert.equal(started, confirm ? 1 : 0);
        assert.equal(notified, 0);
    }
});

test("a closing sole review tab anchors relocation on a neighboring live pane", async () => {
    const start = routeSource.indexOf("const findReviewRelocationAnchor");
    const move = compile(routeSource.slice(start, routeSource.indexOf("export const openFlashcardReviewTab", start)));
    const pane = (id: string, connected = true, count = 1) => ({
        id, element: {isConnected: connected},
        children: Array.from({length: count}, () => ({headElement: {}})),
    });
    const left = pane("left"), right = pane("right"), detached = pane("detached", false), source = pane("review");
    type Pane = typeof source;

    const run = async (position: "tab" | "right" | "bottom", panes: Pane[], sourceID?: string, abort = false,
                       fail = false, accepts = true) => {
        const wrappers = {exports: {} as Record<string, (...args: unknown[]) => unknown>};
        const layout = {panes};
        const events: string[] = [];
        const controller = new AbortController();
        if (abort) { controller.abort(); }
        let open: {options: Record<string, unknown>, anchor?: Pane};
        let handoff: (target: object) => boolean;
        const destination = {};
        runInNewContext(move, {...wrappers, window: {siyuan: {layout: {centerLayout: layout},
            languages: {spaceRepetition: "Study"}}},
        getAllWnds: (parent: typeof layout, result: Pane[]) => result.push(...parent.panes),
        genUUID: () => "transfer-id", createFlashcardReviewTabData: () => ({sameSession: true}),
        registerFlashcardSurfaceTransfer: (id: string, attach: typeof handoff) => {
            assert.equal(id, "transfer-id");
            handoff = attach;
            return () => { events.push("release"); };
        },
        openFile: async (options: Record<string, unknown>, anchor?: Pane) => {
            open = {options, anchor};
            if (fail) { throw new Error("open failed"); }
            handoff(destination);
        }});
        const moved = wrappers.exports.moveFlashcardReviewToTab({}, "set", "Review", {reviewMode: "normal"},
            position, (mount: object) => {
                events.push("attach");
                assert.equal(mount, destination);
                return accepts;
            }, sourceID ? {signal: controller.signal, element: {closest: () => ({dataset: {id: sourceID}})}} : undefined);
        if (fail) {
            await assert.rejects(moved as Promise<boolean>, /open failed/);
            assert.deepEqual(events, ["release"]);
        } else {
            assert.equal(await moved, !abort && accepts);
            assert.deepEqual(events, abort ? [] : ["attach", "release"]);
        }
        return open;
    };

    const samePanel = await run("tab", [left, detached, source, right], "review");
    assert.equal(samePanel.anchor, right);
    assert.equal(samePanel.options.position, undefined);
    assert.equal((await run("bottom", [left, source], "review")).anchor, left);
    assert.equal((await run("right", [source, right], "review")).options.position, "right");
    assert.equal((await run("bottom", [left, pane("review", true, 2)], "review")).anchor, undefined);
    assert.equal((await run("bottom", [left, source])).anchor, undefined);
    assert.equal((await run("bottom", [source], "review")).anchor, undefined);
    assert.equal(await run("right", [left, source], "review", true), undefined);
    await run("bottom", [left, source], "review", false, true);
    await run("bottom", [left, source], "review", false, false, false);

    const editor = readFileSync("src/editor/util.ts", "utf8");
    assert.match(editor, /let wnd = anchor\?\.element\.isConnected && anchor\.children\.length \? anchor : undefined;[\s\S]*?if \(!wnd && element\)/);
});
