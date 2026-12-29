import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {compile, Logger} from "sass";
import {canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {runInNewContext} from "node:vm";
import {createSourceFile, isVariableStatement, ModuleKind, ScriptTarget, transpileModule} from "../testSupport/typescript.mjs";
import {getFlashcardLocateBlockID, isCurrentFlashcardLocateTarget, setFlashcardLocateBlockID} from "./flashcardLocate";
import {escapeAriaLabel, escapeAttr, escapeHtml} from "../util/escape";
import {getHiddenFlashcardAnswers} from "./flashcardMode";
import {matchShortcut} from "../util/shortcut";
import {flashcardV2CurrentCardShortcuts, getFlashcardV2ReviewShortcutAction} from "./flashcardV2State";

const breadcrumbGlobals = {
    breadcrumbArrow: '<svg class="protyle-breadcrumb__arrow"></svg>',
    breadcrumbItemContents: (item: {name: string}) => item.name ?
        `<span class="protyle-breadcrumb__text">${escapeHtml(item.name)}</span>` : "<svg></svg>",
    closeFlashcardPathPanels() {},
    flashcardV2SaveShortcut: () => 'aria-keyshortcuts="Control+Enter Meta+Enter" data-tooltip-shortcut="Ctrl+Enter"',
    escapeAriaLabel, escapeAttr, escapeHtml,
    window: {siyuan: {config: {editor: {}}, languages: {_kernel: {16: "Document"}}}},
};

const loadSurface = (globals: Record<string, unknown>, name = "createSessionSurface") => {
    const path = "src/card/flashcardV2Session.ts";
    const source = createSourceFile(path, readFileSync(path, "utf8"));
    const declaration = source.statements.find(statement => isVariableStatement(statement) &&
        statement.declarationList.declarations.some(item => item.name.getText(source) === name));
    assert.ok(declaration);
    const compiled = transpileModule(`${declaration.getText(source)}\nexports.create = ${name};`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const exports: any = {};
    runInNewContext(compiled, {exports, queueMicrotask, ...globals});
    return exports.create;
};

test("manual speech stops on a second click and reads only revealed answers", () => {
    class Utterance {
        onend: () => void;
        constructor(readonly text: string) {}
    }
    const spoken: Array<Utterance & {rate?: number}> = [];
    const flashcard = {autoRead: false, speechRate: 0};
    let stopped = 0;
    const playback = loadSurface({
        flashcardV2SpeechText: loadSurface({getHiddenFlashcardAnswers, Node: {TEXT_NODE: 3}}, "flashcardV2SpeechText"),
        SpeechSynthesisUtterance: Utterance,
        window: {
            siyuan: {config: {appearance: {lang: "en"}, flashcard}},
            speechSynthesis: {speak: (value: Utterance) => spoken.push(value), cancel: () => stopped++},
        },
    }, "prepareFlashcardV2Playback");
    let reveal = false;
    const surface = {classList: {contains: (name: string) => !reveal && name === "card__block--hidemark"}};
    const text = (textContent: string) => ({nodeType: 3, textContent});
    const mark = {childNodes: [text(" hidden mark")]};
    const occlusion = {childNodes: [text(" hidden occlusion")]};
    const front = {
        childNodes: [text("  Question   "), mark, occlusion],
        querySelectorAll(selector: string) {
            if (selector === 'span[data-type~="mark"]') { return [mark]; }
            return selector.includes("[inert]") ? [occlusion] : [];
        },
    };
    const back = {childNodes: [] as Text[], querySelectorAll: (): Element[] => []};
    const controller = playback({template: {}}, surface, front, back, false);
    controller.speak("front");
    assert.equal(spoken[0].text, "Question");
    const first = stopped;
    controller.speak("front");
    assert.equal(spoken.length, 1);
    assert.equal(stopped, first + 1);
    controller.speak("front");
    spoken[0].onend();
    controller.speak("front");
    assert.equal(spoken.length, 2);
    reveal = true;
    controller.speak("back");
    assert.equal(spoken[2].text, "Question hidden mark");
    controller.activate("front");
    assert.equal(spoken.length, 3);
    reveal = false;
    flashcard.autoRead = true;
    flashcard.speechRate = 150;
    controller.activate("front");
    assert.equal(spoken[3].text, "Question");
    assert.equal(spoken[3].rate, 1.5);
    controller.activate("back");
    assert.equal(spoken.length, 4);
    controller.speak("back");
    assert.equal(spoken[4].rate, 1.5);
    playback({template: {frontSpec: {tts: {enabled: false}}}}, surface, front, back, false).activate("front");
    assert.equal(spoken.length, 5);
    flashcard.autoRead = false;
    flashcard.speechRate = 0;
    playback({template: {frontSpec: {tts: {autoPlay: true, rate: 0.75}}}}, surface, front, back, false).activate("front");
    assert.equal(spoken[5].rate, 0.75);
});

test("speech boundaries highlight visible text across formatting and clear on card changes", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const mode = transpileModule(readFileSync("src/card/flashcardMode.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const result = await runBrowserCase(async ({mode, speech, playback}) => {
        const exports = {} as typeof import("./flashcardMode");
        new Function("exports", mode)(exports);
        const read = new Function("getHiddenFlashcardAnswers", "return " + speech)(exports.getHiddenFlashcardAnswers);
        let current: SpeechSynthesisUtterance;
        const prepare = new Function("window", "flashcardV2SpeechText", "return " + playback)({
            siyuan: {config: {flashcard: {autoRead: true}, appearance: {lang: "zh-CN"}}},
            speechSynthesis: {cancel() {}, speak(value: SpeechSynthesisUtterance) { current = value; }},
        }, read);
        document.body.innerHTML = '<div class="card__block--hidemark"><p>  先读   主<b>动</b><span data-type="mark">答案</span>回忆</p></div>';
        const surface = document.body.firstElementChild;
        const controller = prepare({template: {}}, surface, surface.firstElementChild, document.createElement("div"), false);
        controller.activate("front");
        const boundary = () => current.onboundary(new SpeechSynthesisEvent("boundary", {utterance: current, charIndex: 3, charLength: 4}));
        boundary();
        const highlighted = Array.from(CSS.highlights.get("flashcard-speech")).join("");
        controller.activate("back");
        boundary();
        return [current.text, highlighted, CSS.highlights.has("flashcard-speech")].join("|");
    }, {mode, speech: loadSurface({}, "flashcardV2SpeechText").toString(),
        playback: loadSurface({}, "prepareFlashcardV2Playback").toString()}, "", {show: false});
    assert.equal(result.trim(), "先读 主动回忆|主动回忆|false");
});

test("document flashcards prepend nonempty plain and rich titles without assigning them a block ID", async () => {
    const blockID = "document";
    const body = '<div data-node-id="paragraph">Body</div>';
    const title = '<div data-document-title="true" data-node-id="document"><span data-type="mark">Answer</span></div>';
    const plain = '<div data-document-title="true" data-node-id="document">Plain title</div>';
    const cases = [{title, format: "inline-ast"}, {title: plain, format: "plain"},
        {title, format: "inline-ast", empty: true}, {title: undefined, format: "plain"}];
    for (const current of cases) {
        let requested = false;
        let rendered = "";
        const template = {
            innerHTML: "",
            content: {
                querySelectorAll: () => [{dataset: {nodeId: "paragraph"}}],
                querySelector: () => ({
                    classList: {add: (name: string) => {
                        assert.equal(name, "h1");
                        template.innerHTML = template.innerHTML.replace("<div ", '<div class="h1" ');
                    }},
                    removeAttribute: (attribute: string) => {
                        assert.equal(attribute, "data-node-id");
                        template.innerHTML = template.innerHTML.replace(' data-node-id="document"', "");
                    },
                    get outerHTML() { return template.innerHTML; },
                }),
            },
        };
        const loadDOMs = loadSurface({
            document: {createElement: () => template},
            fetchPost: async (url: string, input: {ids: string[]}, loaded: (response: unknown) => void) => {
                assert.equal(url, "/api/block/getBlockDOMs");
                assert.equal(input.ids.join(), blockID);
                loaded({data: {[blockID]: body}});
            },
            fetchSyncPost: async (url: string, input: {id: string}) => {
                assert.equal(url, "/api/block/getDocTitle");
                assert.equal(input.id, blockID);
                requested = true;
                return current.title ? {code: 0, data: {
                    format: current.format, empty: current.empty, blockDOM: current.title,
                }} : {code: -1};
            },
        }, "loadFlashcardV2DOMs");
        await loadDOMs({schema: {builtinType: "block-flashcard"}, card: {}}, [{entityID: blockID}], (doms: Record<string, string>) => {
            rendered = doms[blockID];
        });
        assert.equal(requested, true);
        assert.equal(rendered, (current.title && !current.empty ? current.title.replace(' data-node-id="document"', "").replace("<div ", '<div class="h1" ') : "") + body);
    }
});

test("a folded list source displays its answer according to the flashcard list setting", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const mode = transpileModule(readFileSync("src/card/flashcardMode.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const css = ["src/assets/scss/business/_card.scss", "src/assets/scss/protyle/_wysiwyg.scss"]
        .map(file => compile(file, {logger: Logger.silent}).css).join("\n");
    const output = await runBrowserCase(async ({mode}, css) => {
        const exports = {} as typeof import("./flashcardMode");
        new Function("exports", mode)(exports);
        document.head.appendChild(document.createElement("style")).textContent = css;
        const card = document.body.appendChild(document.createElement("section"));
        card.className = "card__block card__v2-session";
        card.innerHTML = '<div data-flashcard-face><div class="protyle-wysiwyg"><div data-flashcard-reference="question">' +
            '<div class="li" data-type="NodeListItem" data-node-id="question" fold="1">' +
            '<div class="protyle-action"></div><div class="p">Question</div>' +
            '<div class="list" data-node-id="answer"><div class="li" data-type="NodeListItem" fold="1">Answer</div></div>' +
            "</div></div></div></div>";
        const reference = card.querySelector("[data-flashcard-reference]");
        const answer = card.querySelector(".list");
        const visible = () => getComputedStyle(answer).display !== "none";
        if (visible()) { throw Error("The source should start folded"); }
        exports.prepareFlashcardBlockReference(reference);
        if (!visible() || !answer.firstElementChild.hasAttribute("fold")) {
            throw Error("Only the source list item should unfold");
        }
        const config = {list: true, mark: false, heading: false, blockquote: false, callout: false, superBlock: false};
        if (exports.hasFlashcardAnswer(reference.parentElement, {...config, list: false}) ||
            !exports.hasFlashcardAnswer(reference.parentElement, config)) {
            throw Error("The list setting should control answer detection");
        }
        exports.hideFlashcardAnswer(card, config);
        if (visible()) { throw Error("The answer should be hidden before reveal"); }
        exports.showFlashcardAnswer(card);
        if (!visible()) { throw Error("The answer should be visible after reveal"); }
        const item = card.querySelector<HTMLElement>(".li");
        for (const frontend of ["desktop", "mobile", "browser-mobile"]) {
            document.documentElement.dataset.frontend = frontend;
            const indent = frontend === "desktop" ? "34px" : "16px";
            for (const dir of ["ltr", "rtl"]) {
                item.dir = dir;
                item.classList.toggle("protyle-block--rtl", dir === "rtl");
                if (getComputedStyle(answer).marginInlineStart !== indent) {
                    throw Error("Unexpected nested list indentation on " + frontend + " in " + dir);
                }
            }
        }
        card.firstElementChild.removeAttribute("data-flashcard-face");
        if (getComputedStyle(answer).marginInlineStart !== "16px") { throw Error("Mobile editor and review indents differ"); }
        return "Folded list answer verified";
    }, {mode}, css);
    assert.match(output, /Folded list answer verified/);
});

test("moving a session retires the old host without destroying state", async () => {
    const titleClasses = new Set<string>();
    const content = {className: "", innerHTML: "", dataset: {}, isConnected: true, focus() {}, remove() {},
        querySelector: () => ({classList: {toggle: (name: string, enabled: boolean) =>
            enabled ? titleClasses.add(name) : titleClasses.delete(name)}})};
    const events: string[] = [];
    const root = {
        setAttribute() {},
        querySelector: () => ({setAttribute: (attribute: string, value: string) => {
            assert.equal(attribute, "aria-label");
            assert.equal(value, "Review");
        }, appendChild: (element: typeof content) => assert.equal(element, content)}),
        firstElementChild: {addEventListener() {}},
    };
    const create = loadSurface({
        Constants: {DIALOG_OPENCARD: "cards"},
        document: {createElement: () => content},
        Dialog: class {
            element = root;
            constructor(private options: {destroyCallback: () => void}) {}
            destroy() { events.push("close-dialog"); this.options.destroyCallback(); }
        },
    }, "createMovableSessionSurface");
    const surface = create({title: "Review", content: "active review", destroyCallback: () => events.push("end-session")});
    assert.deepEqual([...titleClasses], ["resize__move"]);
    const controller = new AbortController();
    const mount = {signal: controller.signal,
        element: {replaceChildren: (element: typeof content) => assert.equal(element, content)},
        close: () => { events.push("close-tab"); controller.abort(); }};
    assert.equal(surface.move(mount), true);
    assert.deepEqual([...titleClasses], ["fn__none"]);
    assert.deepEqual(events, ["close-dialog"]);
    assert.equal(surface.mount, mount);
    assert.equal(surface.move(), true);
    assert.deepEqual([...titleClasses], ["resize__move"]);
    assert.equal(surface.element, content);
    assert.deepEqual(events, ["close-dialog", "close-tab"]);
    assert.equal(surface.mount, undefined);
    surface.destroy();
    await Promise.resolve();
    assert.deepEqual(events, ["close-dialog", "close-tab", "close-dialog", "end-session"]);
});

test("another practice round waits for the dialog closing lifecycle to finish", async () => {
    const calls: string[] = [];
    let finishClosing: () => void;
    const create = loadSurface({Dialog: class {
        element = {};
        constructor(options: {destroyCallback: () => void}) {
            finishClosing = () => {
                options.destroyCallback();
                calls.push("removed-from-dialogs");
            };
        }
        destroy() { calls.push("closing"); }
    }});
    const surface = create({destroyCallback: () => calls.push("cleanup")});
    surface.dispose(() => calls.push("start-practice"));
    assert.deepEqual(calls, ["closing"]);
    finishClosing();
    assert.deepEqual(calls, ["closing", "cleanup", "removed-from-dialogs"]);
    await Promise.resolve();
    assert.deepEqual(calls, ["closing", "cleanup", "removed-from-dialogs", "start-practice"]);
});

test("practice replaces a mounted session without closing its tab or leaving abort listeners", () => {
    const calls: string[] = [];
    const controller = new AbortController();
    const create = loadSurface({document: {
        createElement: () => ({style: {}, remove: () => calls.push("remove-surface")}),
    }});
    const mount = {
        element: {replaceChildren: () => calls.push("mount")},
        signal: controller.signal,
        close: () => { calls.push("close-tab"); controller.abort(); },
    };
    const first = create({content: "first", destroyCallback: () => calls.push("cleanup-first")}, mount);
    let second: ReturnType<typeof create>;
    first.dispose(() => {
        second = create({content: "second", destroyCallback: () => calls.push("cleanup-second")}, mount);
    });
    assert.deepEqual(calls, ["mount", "cleanup-first", "remove-surface", "mount"]);
    assert.equal(controller.signal.aborted, false);
    second.destroy();
    assert.deepEqual(calls, ["mount", "cleanup-first", "remove-surface", "mount", "close-tab",
        "cleanup-second", "remove-surface"]);
});

test("review reuses the modal shell while restoring its active header and close lifecycle", async () => {
    for (const mobile of [false, true]) {
        const calls: string[] = [];
        const hidden = new Set<string>();
        const attributes = new Map([["aria-labelledby", "completion"]]);
        const header = {id: "completion", textContent: "Review scope", innerHTML: "Review scope",
            classList: {toggle: (name: string, value: boolean) => value ? hidden.add(name) : hidden.delete(name)}};
        const body = {replaceChildren: () => calls.push("mount-review")};
        const container = {style: {width: "520px", height: ""}, querySelector: () => header,
            setAttribute: (name: string, value: string) => attributes.set(name, value),
            removeAttribute: (name: string) => attributes.delete(name)};
        const titleClasses = new Set<string>();
        const content = {className: "", innerHTML: "", dataset: {}, style: {}, remove() {},
            querySelector: () => ({classList: {toggle: (name: string, value: boolean) =>
                value ? titleClasses.add(name) : titleClasses.delete(name)}})};
        let finishClosing: () => void;
        let rootKey: string;
        class Shell {
            element = {
                setAttribute: (_name: string, value: string) => { rootKey = value; },
                querySelector: (selector: string) => selector === ".b3-dialog__body" ? body : container,
            };
            constructor(options: {destroyCallback: () => void}) {
                finishClosing = () => options.destroyCallback();
            }
            destroy() { calls.push("close-shell"); }
        }
        const globals = {Dialog: Shell, AdaptiveDialog: Shell, AbortController, Constants: {DIALOG_OPENCARD: "cards"},
            document: {createElement: () => content}};
        const openCompletion = loadSurface(globals);
        const completion = openCompletion({title: "Review scope", mobileSheet: mobile ? {} : undefined}, undefined, true);
        const surface = loadSurface(globals, mobile ? "createSessionSurface" : "createMovableSessionSurface")(
            {title: mobile ? undefined : "Review scope", content: "active", width: "80vw", height: "70vh",
                destroyCallback: () => calls.push("cleanup")}, completion.dialogMount);
        assert.equal(rootKey, "cards");
        assert.equal(surface.mount, undefined);
        assert.deepEqual([...hidden], ["fn__none"]);
        assert.equal(attributes.get("aria-label"), "Review scope");
        assert.equal(attributes.has("aria-labelledby"), false);
        assert.equal(container.style.width, mobile ? "520px" : "80vw");
        if (!mobile) {
            assert.deepEqual([...titleClasses], ["resize__move"]);
            assert.equal(surface.move(), false);
        }
        surface.dispose(() => calls.push("open-pending"));
        assert.deepEqual(calls, ["mount-review", "close-shell"]);
        finishClosing();
        assert.deepEqual(calls, ["mount-review", "close-shell", "cleanup"]);
        await Promise.resolve();
        assert.deepEqual(calls, ["mount-review", "close-shell", "cleanup", "open-pending"]);
    }
});

test("mobile and desktop review group marks, management and scheduling controls", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const flashcardSessionTitle =");
    const end = source.indexOf("const renderFlashcardV2Card =", start);
    const render = runInNewContext(transpileModule(`${source.slice(start, end)}
        ({phone: sessionContent(true, "Review", false, false, 0, true), mobile: sessionContent(true, "Review <cards>"), desktop: sessionContent(false, "Review <cards>")});`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {...breadcrumbGlobals, flashcardV2ReviewCounterHTML: () => "<button data-flashcard-count></button>",
        window: {siyuan: {languages: {breadcrumb: "Breadcrumb", riffCard: "Flashcards", flashcardCurrentCardDecks: "Card decks"}}}});
    assert.match(render.desktop, /card__v2-session-header[\s\S]*#iconRiffCard[\s\S]*Review &lt;cards>[\s\S]*data-flashcard-count/);
    assert.match(render.desktop, /card__v2-session-heading">\s*<span data-flashcard-title[\s\S]*?<\/span>\s*<button data-flashcard-count><\/button>\s*<\/div>\s*<div data-flashcard-marks/);
    for (const markup of [render.mobile, render.desktop]) {
        assert.match(markup, /data-flashcard-front[\s\S]*class="fn__none" data-flashcard-inline-editor/);
        assert.match(markup, /data-flashcard-inline-actions[^>]*fn__none[^>]*>\s*<button data-type="resume-review"/);
    }
    for (const markup of [render.mobile, render.desktop]) {
        const header = markup.slice(0, markup.indexOf("card__v2-session-breadcrumb"));
        assert.match(header, /data-flashcard-marks[\s\S]*data-type="flag"[\s\S]*data-type="card-tags"[\s\S]*data-type="edit-later"[\s\S]*data-flashcard-toolbar/);
        assert.match(header, /data-flashcard-toolbar[\s\S]*data-type="edit-source"[\s\S]*data-type="read-aloud"[\s\S]*data-type="more"/);
        assert.equal(markup.match(/data-type="card-decks"/g)?.length, 1);
        assert.match(markup, /data-type="card-decks"[^>]*aria-label="Card decks"[^>]*aria-haspopup="dialog" disabled/);
        const footer = markup.slice(markup.indexOf("card__v2-session-footer"));
        assert.match(footer, /data-flashcard-action="ratings"[\s\S]*data-type="study-later"[\s\S]*data-type="schedule"/);
        assert.equal(footer.indexOf('data-type="undo-review"') < footer.indexOf('data-flashcard-action="ratings"'), markup === render.desktop);
        assert.doesNotMatch(markup, /data-type="skip"/);
    }
    assert.match(render.desktop, /data-type="more"[\s\S]*data-type="review-placement"[^>]*aria-haspopup="menu"[\s\S]*data-type="review-fullscreen"/);
    assert.doesNotMatch(render.mobile, /data-type="review-placement"|data-type="review-fullscreen"/);
    assert.doesNotMatch(render.phone, /data-type="review-placement"/);
    assert.match(render.phone, /data-type="more"[\s\S]*data-type="review-fullscreen" class="toolbar__button ariaLabel"[^>]*aria-pressed="false"/);
    assert.match(render.desktop, /data-type="edit-later"[^>]*data-tooltip-shortcut="T"[^>]*>[\s\S]*?#iconClock/);
    assert.match(render.desktop, /data-type="schedule"[^>]*>[\s\S]*?#iconCalendar/);
    assert.match(source, /id: "flashcardV2Skip",\s*icon: "iconForward",\s*label: lang\.skip/);
    assert.match(render.desktop, /data-type="read-aloud"[^>]*aria-keyshortcuts="R"/);
    for (const html of [render.desktop, render.mobile]) {
        assert.match(html, /data-type="study-later"[^>]*aria-keyshortcuts="Z"/);
    }
    assert.match(render.desktop, /data-type="undo-review"[^>]*data-tooltip-shortcut="P \/ Q"/);
    assert.match(render.desktop, /data-type="resume-review"[^>]*data-tooltip-shortcut="Ctrl\+Enter"/);
    assert.doesNotMatch(render.desktop, /<details/);
    assert.match(render.mobile, /card__v2-session-header toolbar toolbar--border[\s\S]*#iconRiffCard[\s\S]*Flashcards/);
    assert.match(render.mobile, /card__v2-session-meta[^>]*>\s*<button[^>]*data-type="review-info"[^>]*aria-expanded="false"><span class="protyle-breadcrumb__icon">Breadcrumb<\/span><\/button>[\s\S]*?data-flashcard-count[\s\S]*?<\/div>\s*<div data-flashcard-info[^>]*hidden>/);
    assert.match(render.mobile, /data-type="flag"[^>]*toolbar__button/);
    for (const markup of [render.mobile, render.desktop]) {
        assert.match(markup, /data-type="show"[^>]*b3-button--text[^>]*>\s*<div class="card__icon" aria-hidden="true">👀<\/div>/u);
    }

    const sheet = {initiallyExpanded: true};
    const create = loadSurface({AdaptiveDialog: class {
        element = {};
        constructor(options: {mobileSheet: typeof sheet}) {
            assert.equal(options.mobileSheet, sheet);
        }
    }});
    assert.ok(create({mobileSheet: sheet}).element);
});

test("mobile review keeps its toolbar in one row and its ratings above separate queue controls", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const counterSource = transpileModule(readFileSync("src/card/flashcardV2ReviewCounter.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const counter = runInNewContext(counterSource + "\nexports;", {exports: {}, require: () => ({escapeAttr}),
        window: {siyuan: {languages: {flashcardSessionProgress: "Review progress"}}}});
    const flashcardSessionTitle = loadSurface(breadcrumbGlobals, "flashcardSessionTitle");
    const render = loadSurface({...breadcrumbGlobals, flashcardSessionTitle,
        flashcardV2ReviewCounterHTML: counter.flashcardV2ReviewCounterHTML,
        window: {speechSynthesis: {}, siyuan: {languages: JSON.parse(readFileSync("appearance/langs/zh-CN.json", "utf8"))}}}, "sessionContent");
    const css = (entry: string) => compile("src/assets/scss/" + entry + ".scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (data, desktopStyles) => {
        const style = document.head.appendChild(document.createElement("style"));
        for (const width of [850, 812, 320, 375, 430]) {
            const mobile = width < 850;
            style.textContent = (width === 320 ? data.dark : data.light) + (mobile ? data.mobileStyles : desktopStyles);
            document.body.style.setProperty("--b3-font-size", width === 430 ? "20px" : "16px");
            document.body.classList.toggle("mobile-bottom-sheet-dialog", mobile);
            document.body.toggleAttribute("data-flashcard-v2-review", !mobile);
            document.body.innerHTML = mobile ? data.mobile : data.desktop;
            const surface = document.querySelector<HTMLElement>(".card__v2-session");
            surface.style.width = width + "px";
            let header = surface.querySelector<HTMLElement>(".card__v2-session-header");
            if (mobile) {
                const exports = {} as typeof import("./flashcardV2ReviewCounter");
                class AdaptiveDialog {
                    element = document.body.appendChild(document.createElement("div"));
                    destroy: () => void;
                    constructor({content, destroyCallback}: {content: string; destroyCallback: () => void}) {
                        this.element.innerHTML = content;
                        this.destroy = () => {
                            this.element.remove();
                            destroyCallback();
                        };
                    }
                }
                new Function("exports", "require", data.counterSource)(exports, () =>
                    ({escapeHtml: String, reviewStateLabel: String, AdaptiveDialog}));
                Object.assign(window, {siyuan: {languages: {flashcardNewCard: "New", flashcardReviewCard: "Review",
                    flashcardSessionProgress: "Review progress", flashcardSessionCompleted: "Completed", close: "Close"}}});
                const bound = exports.bindFlashcardV2ReviewCounter(surface, true, () => undefined);
                const panel = surface.querySelector<HTMLElement>("[data-flashcard-info]");
                const meta = surface.querySelector(".card__v2-session-meta");
                const toggle = meta.querySelector<HTMLButtonElement>('[data-type="review-info"]');
                const counterButton = meta.querySelector<HTMLButtonElement>("[data-flashcard-counter]");
                const count = counterButton.querySelector<HTMLElement>("[data-flashcard-count]");
                const progress = {newCards: {position: 1, total: 3}, oldCards: {position: 2, total: 4},
                    completed: 2, remaining: 5, total: 7, new: 3, learning: 0, review: 4, relearning: 0, skipped: 0};
                bound.update(progress);
                const position = counterButton.getBoundingClientRect();
                const pill = toggle.querySelector<HTMLElement>(".protyle-breadcrumb__icon");
                if (!panel.hidden || !position.width || position.left <= toggle.getBoundingClientRect().right ||
                    [counterButton, toggle].some(button => button.offsetWidth < 44 || button.offsetHeight < 44) ||
                    pill.offsetHeight !== 24 ||
                    count.textContent !== "1 / 3 + 2 / 4" ||
                    meta.querySelectorAll("button").length !== 3 ||
                    meta.querySelector('[data-type="card-decks"]').getBoundingClientRect().width < 44 ||
                    counterButton.querySelector("use").getAttribute("xlink:href") !== "#iconInfo" ||
                    counterButton.getAttribute("aria-haspopup") !== "dialog" || counterButton.hasAttribute("aria-pressed")) {
                    throw Error("Progress is visible and tappable beside the collapsed breadcrumb");
                }
                const hitArea = toggle.getBoundingClientRect();
                for (const y of [hitArea.top + 2, hitArea.bottom - 2]) {
                    if (document.elementFromPoint(hitArea.left + 5, y) !== toggle) { throw Error("Breadcrumb hit area"); }
                }
                toggle.focus();
                const transparent = "rgba(0, 0, 0, 0)";
                if (!toggle.matches(":focus-visible") || getComputedStyle(pill).outlineStyle === "none" ||
                    getComputedStyle(pill).backgroundColor === transparent || getComputedStyle(toggle).backgroundColor !== transparent ||
                    getComputedStyle(toggle).getPropertyValue("-webkit-tap-highlight-color") !== transparent) {
                    throw Error("Only the breadcrumb label should show feedback inside the transparent touch target");
                }
                toggle.blur();
                toggle.click();
                if (panel.hidden || toggle.getAttribute("aria-expanded") !== "true" ||
                    counterButton.getBoundingClientRect().top !== position.top) {
                    throw Error("Opening the breadcrumb moves or hides the progress");
                }
                toggle.click();
                if (!panel.hidden || toggle.getAttribute("aria-expanded") !== "false") { throw Error("Collapse breadcrumb"); }
                counterButton.click();
                const details = document.querySelector("[data-flashcard-queue-details]");
                if (!details?.textContent.includes("Completed2") || !count.offsetWidth) {
                    throw Error("Opening details must keep the counts visible");
                }
                bound.update({...progress, completed: 3, newCards: {position: 2, total: 3}});
                if (!details.textContent.includes("Completed3") || !count.offsetWidth ||
                    String(count.textContent) !== "2 / 3 + 2 / 4") {
                    throw Error("A progress update must refresh both the counts and details");
                }
                document.querySelector<HTMLButtonElement>(".b3-dialog__action button").click();
                if (!count.offsetWidth || String(count.textContent) !== "2 / 3 + 2 / 4" ||
                    document.querySelector("[data-flashcard-queue-details]")) {
                    throw Error("Closing details must keep the latest counts visible");
                }
                const reference = document.createElement("div");
                reference.className = "toolbar toolbar--border mobile-topbar";
                document.body.appendChild(reference);
                const documentToolbarHeight = reference.getBoundingClientRect().height;
                reference.remove();
                if (header.getBoundingClientRect().height !== documentToolbarHeight) {
                    throw Error("Review toolbar differs in height from document toolbar");
                }
                const title = header.querySelector<HTMLElement>(".toolbar__title .fn__ellipsis");
                const logo = header.querySelector<SVGElement>(".toolbar__title .block__logoicon");
                if (title.scrollWidth > title.clientWidth || logo.getBoundingClientRect().width < parseFloat(getComputedStyle(title).fontSize)) {
                    throw Error("Flashcard title is clipped at " + width + " px");
                }
                bound.destroy();
                const phone = document.createElement("div");
                phone.innerHTML = data.phone;
                const phoneHeader = phone.querySelector<HTMLElement>(".card__v2-session-header");
                header.replaceWith(phoneHeader);
                header = phoneHeader;
                const fullscreen = header.querySelector<HTMLButtonElement>('[data-type="review-fullscreen"]');
                if (!fullscreen || fullscreen.nextElementSibling ||
                    fullscreen.offsetHeight < 44 || fullscreen.getBoundingClientRect().right > header.getBoundingClientRect().right) {
                    throw Error("Phone fullscreen must stay visible at " + width);
                }
            } else {
                header.querySelector("[data-flashcard-title]").classList.add("fn__none");
                const count = header.querySelector("[data-flashcard-count]");
                count.textContent = "1 / 3 + 2 / 4";
                const counter = count.parentElement.getBoundingClientRect();
                const heading = count.closest(".card__v2-session-heading").getBoundingClientRect();
                if (Math.abs(heading.width - counter.width) > 1) { throw Error("Mounted review reserves space for a hidden title"); }
            }
            if (mobile && (header.clientWidth !== width || header.scrollWidth > width || ![...header.querySelectorAll("button")].every(button =>
                button.offsetWidth >= 44 && Math.abs(button.getBoundingClientRect().top - header.querySelector("button").getBoundingClientRect().top) <= 1))) {
                throw Error("Toolbar overflow at " + width);
            }
            surface.querySelectorAll("[data-rating-interval]").forEach(item => { item.textContent = "10 分钟"; });
            let actionBottom: number;
            const undo = surface.querySelector<HTMLButtonElement>("[data-flashcard-undo]");
            const later = surface.querySelector<HTMLButtonElement>('[data-type="study-later"]');
            const schedule = surface.querySelector('[data-type="schedule"]');
            if (!undo.disabled || undo.getBoundingClientRect().width < 44) { throw Error("Unavailable undo must keep its place"); }
            later.disabled = false;
            for (const revealed of [false, true]) {
                surface.querySelector('[data-flashcard-action="reveal"]').classList.toggle("fn__none", revealed);
                surface.querySelector('[data-flashcard-action="ratings"]').classList.toggle("fn__none", !revealed);
                if (mobile) {
                    const buttons = [...surface.querySelectorAll<HTMLButtonElement>(revealed ? "[data-rating]" : '[data-type="show"]')];
                    const rects = buttons.map(button => button.getBoundingClientRect());
                    const first = rects[0];
                    const last = rects[rects.length - 1];
                    if (last.right - first.left < width - 20 || rects.some(rect =>
                        Math.abs(rect.width - first.width) > 1 || rect.top !== first.top)) { throw Error("Rating columns at " + width); }
                    if (actionBottom !== undefined && Math.abs(first.bottom - actionBottom) > 1) { throw Error("Footer shifted at " + width); }
                    actionBottom = first.bottom;
                    if (revealed) {
                        const footer = surface.querySelector(".card__v2-session-footer");
                        const short = footer.getBoundingClientRect();
                        const intervals = [...surface.querySelectorAll<HTMLElement>("[data-rating-interval]")];
                        for (const interval of JSON.parse(data.longIntervals) as string[]) {
                            intervals[3].textContent = interval;
                            const long = footer.getBoundingClientRect();
                            if (Math.abs(long.height - short.height) > 1 || Math.abs(long.bottom - short.bottom) > 1) {
                                throw Error(JSON.stringify({width, interval, short: short.height, long: long.height}));
                            }
                            if (intervals[3].scrollHeight > intervals[3].clientHeight + 1) {
                                throw Error("Clipped rating interval at " + width);
                            }
                        }
                        intervals[3].textContent = "10 分钟";
                    }
                    if (later.getBoundingClientRect().top < first.bottom) { throw Error("Queue controls overlap ratings"); }
                }
                const left = undo.getBoundingClientRect();
                const right = later.getBoundingClientRect();
                const bounds = surface.getBoundingClientRect();
                const end = schedule.getBoundingClientRect();
                const actions = surface.querySelector(revealed ? '[data-flashcard-action="ratings"]' :
                    '[data-flashcard-action="reveal"]').getBoundingClientRect();
                if (Math.abs(actions.left - bounds.left - (bounds.right - actions.right)) > 1) {
                    throw Error("Review actions should be centered at " + width);
                }
                if (end.width < 44 || bounds.right - end.right < 7 ||
                    Math.abs(bounds.right - end.right - (left.left - bounds.left)) > 1) {
                    throw Error("Queue controls need matching side margins at " + width);
                }
                undo.disabled = !undo.disabled;
                if (undo.getBoundingClientRect().left !== left.left || later.getBoundingClientRect().left !== right.left ||
                    left.right >= right.left) { throw Error("Undo and queue controls moved"); }
                if (right.width < 44 || Math.abs(right.height - left.height) > 1 || right.height < 40 ||
                    right.right > schedule.getBoundingClientRect().left + 1) { throw Error("Queue action hit area"); }
                for (const y of [right.top + 3, right.bottom - 3]) {
                    if (!later.contains(document.elementFromPoint(right.left + 3, y))) { throw Error("Queue action hit test"); }
                }
            }
            const footer = surface.querySelector<HTMLElement>(".card__v2-session-footer");
            const ratings = [...footer.querySelectorAll<HTMLElement>("[data-rating]")];
            const font = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
            const icon = ratings[0].querySelector(".card__icon");
            const original = ratings[0].getBoundingClientRect();
            const labelSize = font(ratings[0]);
            const iconSize = font(icon);
            let height = original.height;
            if (footer.dataset.ratingButtonSize !== "0") { throw Error("Large must be the default"); }
            for (const size of ["1", "2"]) {
                footer.dataset.ratingButtonSize = size;
                const rect = ratings[0].getBoundingClientRect();
                if (rect.height >= height || rect.height < 44 || rect.width !== original.width ||
                    ratings.some(button => button.scrollHeight > button.clientHeight || button.getBoundingClientRect().top !== rect.top)) {
                    throw Error("Rating button bounds at " + width + " for size " + size);
                }
                if (size === "1" ? font(ratings[0]) !== labelSize || font(icon) !== iconSize :
                    font(ratings[0]) >= labelSize || font(icon) >= iconSize) {
                    throw Error("Rating button typography at " + width + " for size " + size);
                }
                if (mobile) {
                    const reveal = footer.querySelector<HTMLElement>('[data-flashcard-action="reveal"]');
                    const actions = footer.querySelector<HTMLElement>('[data-flashcard-action="ratings"]');
                    actions.classList.add("fn__none");
                    reveal.classList.remove("fn__none");
                    const show = reveal.querySelector("button").getBoundingClientRect();
                    if (Math.abs(show.bottom - rect.bottom) > 1 || Math.abs(show.height - rect.height) > 1) {
                        throw Error("Rating row moved on reveal at " + width + " for size " + size);
                    }
                    reveal.classList.add("fn__none");
                    actions.classList.remove("fn__none");
                }
                height = rect.height;
            }
        }
        return "Layout verified";
    }, {desktop: render(false), mobile: render(true), phone: render(true, "Review", false, false, 0, true), mobileStyles: css("mobile"), counterSource,
        longIntervals: JSON.stringify(["3 个月 30 天", "1年 2个月 23天 18小时", "12 Jahre 11 Monate 24 Tage", "12 месяцев 24 дня 22 часа"]),
        dark: readFileSync("appearance/themes/midnight/theme.css", "utf8"),
        light: readFileSync("appearance/themes/daylight/theme.css", "utf8")}, css("base"), {height: 640, interact: async win => {
        const debug = win.webContents.debugger;
        await debug.sendCommand("DOM.enable");
        await debug.sendCommand("CSS.enable");
        const {root} = await debug.sendCommand("DOM.getDocument");
        const selector = '[data-type="review-info"]';
        const {nodeId} = await debug.sendCommand("DOM.querySelector", {nodeId: root.nodeId, selector});
        const feedback = async (forcedPseudoClasses: string[]) => {
            await debug.sendCommand("CSS.forcePseudoState", {nodeId, forcedPseudoClasses});
            return win.webContents.executeJavaScript(`(() => {
                const toggle = document.querySelector('${selector}');
                const outer = getComputedStyle(toggle);
                if (outer.backgroundColor !== "rgba(0, 0, 0, 0)" || outer.boxShadow !== "none") {
                    throw Error("Breadcrumb feedback filled the touch target");
                }
                return getComputedStyle(toggle.firstElementChild).backgroundColor;
            })()`);
        };
        const idle = await feedback([]);
        if (await feedback(["hover", "active"]) === idle || await feedback(["hover"]) !== idle) {
            throw Error("The breadcrumb label must respond to a press and reset on release");
        }
        return "Layout verified";
    }});
    assert.match(result, /Layout verified/);
});

test("review and preview use editor breadcrumbs and open visible entries before the answer is shown", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const contextStart = source.indexOf("const renderFlashcardV2Context =");
    const contextEnd = source.indexOf("const closeFlashcardPathPanels =", contextStart);
    const markup = source.slice(source.indexOf("const sessionContent ="), source.indexOf("const previewFlashcardV2Image ="));
    const preview = source.slice(source.indexOf("export const openFlashcardV2Preview ="), source.indexOf("export const openFlashcardV2SourceEditor ="));
    for (const surface of [markup, preview]) {
        assert.match(surface, /<div class="protyle-breadcrumb card__v2-session-breadcrumb[^\n]*">\s*<div data-flashcard-path class="protyle-breadcrumb__bar protyle-breadcrumb__bar--nowrap"><\/div>\s*<\/div>/);
    }
    const script = transpileModule(`${source.slice(contextStart, contextEnd)}
        renderFlashcardV2Context(model, "source", [], ["Hidden answer"], {}, body, path, isCurrent);`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    let current = true;
    let breadcrumb: (response: {data: {id: string, name: string}[]}) => void;
    let writes = 0;
    let html = "";
    const path = {get innerHTML() { return html; }, set innerHTML(value: string) { html = value; writes++; }};
    const unlock = runInNewContext(script, {
        model: {source: {sourceType: "block"}, template: {contextPolicy: {type: "block"}}},
        body: {insertAdjacentHTML: () => assert.fail("breadcrumb must stay in its own row")},
        path, isCurrent: () => current,
        flashcardV2PlainText: (text: string) => text.toLowerCase(),
        ...breadcrumbGlobals,
        fetchPost: (url: string, _payload: unknown, callback: typeof breadcrumb) => {
            assert.equal(url, "/api/block/getBlockBreadcrumb");
            breadcrumb = callback;
        },
    });
    assert.equal(path.innerHTML, "");
    breadcrumb({data: [{id: "answer", name: "Hidden answer"}, {id: "source", name: "Question"}]});
    assert.equal(path.innerHTML, "", "a fully concealed path stays empty");
    breadcrumb({data: [{id: "doc", name: "Notebook"}, {id: "answer", name: "Hidden answer"},
        {id: "parent", name: " Topic "}, {id: "source", name: "Question"}]});
    assert.match(path.innerHTML, /data-id="doc"[^>]*>[\s\S]*Notebook[\s\S]*protyle-breadcrumb__arrow[\s\S]*data-id="parent"[^>]*>[\s\S]*Topic/);
    assert.doesNotMatch(path.innerHTML, /Hidden answer|data-popover-readonly/);
    unlock();
    assert.match(path.innerHTML, /Notebook[\s\S]*Hidden answer[\s\S]*Topic/);
    assert.doesNotMatch(path.innerHTML, /data-id="source"/);
    assert.equal(writes, 3);
    unlock();
    assert.equal(writes, 3, "revealing the answer leaves an unchanged breadcrumb in place");
    current = false;
    breadcrumb({data: [{id: "doc", name: "Obsolete"}]});
    assert.doesNotMatch(path.innerHTML, /Obsolete/);
});

test("a document flashcard labels its root even when the breadcrumb response omits its name", () => {
    for (const name of ["Notes <example>", ""]) {
        let writes = 0;
        let html = "";
        const path = {get innerHTML() { return html; }, set innerHTML(value: string) { html = value; writes++; }};
        const render = loadSurface({...breadcrumbGlobals, flashcardV2PlainText: (text: string) => text.toLowerCase(),
            fetchPost: (_url: string, _data: unknown, loaded: (response: unknown) => void) =>
                loaded({data: [{id: "document", type: "NodeDocument", name}]})}, "renderFlashcardV2Context");
        const unlock = render({source: {sourceType: "block"}, template: {}}, "document", [], [], {}, {}, path, () => true);
        assert.match(path.innerHTML, name ? /data-id="document"><span[^>]*>Notes &lt;example/ :
            /data-id="document"><span[^>]*>Document<\/span>/);
        unlock();
        assert.equal(writes, 1);
    }
});

test("review breadcrumbs hide unnamed first-leaf duplicates and short answers while retaining named or later-item context", () => {
    const node = (id: string, type: string, name = "") => ({
        dataset: {nodeId: id, type}, getAttribute: () => name, contains: () => true,
    });
    const contents = {
        tab: [node("tab", "NodeTabItem", "Important topic")],
        duplicate: [node("duplicate", "NodeListItem"), node("quote", "NodeBlockquote"), node("front", "NodeParagraph")],
        answerParent: [node("answerParent", "NodeMindmapItem"), node("answer", "NodeParagraph")],
        named: [node("named", "NodeListItem", "Custom name"), node("front", "NodeParagraph")],
        later: [node("later", "NodeListItem"), node("earlier", "NodeParagraph"), node("front", "NodeParagraph")],
    };
    const entry = (id: string, type: string, name: string) => ({id, type, name});
    const breadcrumb = [
        entry("doc", "NodeDocument", "Notebook"), entry("tabs", "NodeTabs", "All tab content"),
        entry("tab", "NodeTabItem", "Important topic"), entry("duplicate", "NodeListItem", "Image OCR"),
        entry("answerParent", "NodeMindmapItem", "27"), entry("answer", "NodeParagraph", "27"),
        entry("named", "NodeListItem", "Custom name"), entry("later", "NodeListItem", "Earlier note"),
    ];
    const seen: string[] = [];
    const path = {innerHTML: ""};
    const render = loadSurface({
        ...breadcrumbGlobals, flashcardV2PlainText: (value: string) => value.toLowerCase(),
        document: {createElement: () => {
            const template = {innerHTML: ""};
            return {...template, content: {querySelectorAll: () => contents[template.innerHTML as keyof typeof contents] || []},
                set innerHTML(value: string) { template.innerHTML = value; }};
        }},
        fetchPost: (url: string, request: {id?: string, ids?: string[], excludeTypes?: string[]}, loaded: (data: unknown) => void) => {
            seen.push(url);
            if (url.endsWith("Breadcrumb")) {
                assert.equal(request.id, "front");
                assert.deepEqual(Array.from(request.excludeTypes), []);
                loaded({data: breadcrumb});
            } else {
                assert.deepEqual(Array.from(request.ids), ["tab", "duplicate", "answerParent", "named", "later"]);
                loaded({data: Object.fromEntries(request.ids.map(id => [id, id]))});
            }
        },
    }, "renderFlashcardV2Context");
    const unlock = render({source: {sourceType: "qa"}, template: {contextPolicy: {breadcrumb: true, documentTitle: true}}},
        "front", [{entityID: "answer"}], [], {answer: "27"}, {}, path, () => true);
    assert.equal(seen.length, 2);
    assert.match(path.innerHTML, /Important topic[\s\S]*Custom name[\s\S]*Earlier note/);
    assert.doesNotMatch(path.innerHTML, /All tab content|Image OCR|>27</);
    unlock();
    assert.match(path.innerHTML, />27</);
    assert.doesNotMatch(path.innerHTML, /All tab content|Image OCR/);
});

test("operable breadcrumb entries use the platform reference surface and reject obsolete anchors", () => {
    const panels: Array<{targetElement: unknown}> = [];
    const mobile: Array<{blockID: string, isCurrent: () => boolean, readOnly?: boolean}> = [];
    let isMobile = false;
    const bind = loadSurface({
        isMobile: () => isMobile,
        window: {siyuan: {blockPanels: panels}},
        BlockPanel: class {
            targetElement: unknown;
            constructor(options: {targetElement: unknown, refDefs: Array<{refID: string}>, readOnly?: boolean}) {
                this.targetElement = options.targetElement;
                assert.equal(options.refDefs[0].refID, "parent");
                assert.equal(options.readOnly, undefined);
            }
        },
        openMobileReferencedBlock: (options: {isCurrent: () => boolean, readOnly?: boolean}, blockID: string) =>
            mobile.push({blockID, ...options}),
    }, "bindFlashcardSourcePath");
    let click: (event: unknown) => void;
    const surface = {dataset: {dialogClosing: "false"},
        querySelector: () => ({addEventListener: (_type: string, handler: typeof click) => { click = handler; }})};
    bind({}, surface);
    const anchor = {dataset: {id: "parent"}, isConnected: true};
    const event = {target: {closest: () => anchor}};
    click(event);
    click(event);
    assert.equal(panels.length, 1);
    isMobile = true;
    click(event);
    assert.equal(mobile[0].blockID, "parent");
    assert.equal(mobile[0].readOnly, undefined);
    assert.equal(mobile[0].isCurrent(), true);
    anchor.isConnected = false;
    assert.equal(mobile[0].isCurrent(), false);
});

test("review shows toolbar controls without hover and puts undo to the left of the answer and rating buttons", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const markup = source.slice(source.indexOf("const flashcardSessionTitle ="), source.indexOf("const renderFlashcardV2Card ="));
    const script = transpileModule(`${markup}\nsessionContent();`, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const html = runInNewContext(script, {
        ...breadcrumbGlobals, flashcardV2ReviewCounterHTML: () => "",
        window: {speechSynthesis: {}, siyuan: {languages: {flashcardFlag: "Flag", skip: "Skip"}}},
    }) as string;
    const toolbar = html.slice(html.indexOf("data-flashcard-marks"), html.indexOf("card__v2-session-body"));
    assert.match(toolbar, /<button data-type="flag"[^>]*block__icon--show[^>]*aria-label="Flag" aria-haspopup="menu"/);
    for (const action of ["read-aloud", "edit-source", "more"]) {
        assert.match(toolbar, new RegExp(`<button data-type="${action}" class="block__icon block__icon--show ariaLabel`));
    }
    assert.doesNotMatch(html, /data-type="toggle-outline"|data-flashcard-outline/);
    assert.doesNotMatch(toolbar, /data-type="undo-review"/);
    assert.match(html, /class="card__v2-session-footer">\s*<button data-flashcard-undo data-type="undo-review"[^>]*disabled>[\s\S]*#iconLeft[\s\S]*data-flashcard-action="reveal"[\s\S]*data-flashcard-action="ratings"/);
    assert.equal(html.match(/data-type="undo-review"/g)?.length, 1);
    const withoutSpeech = runInNewContext(script,
        {...breadcrumbGlobals, flashcardV2ReviewCounterHTML: () => "", window: {siyuan: {languages: {}}}});
    assert.match(withoutSpeech, /<button data-type="read-aloud"[^>]*class="[^"]*fn__none/);
    for (const rating of ["again", "hard", "good", "easy"]) {
        assert.match(html, new RegExp(`<button data-rating="${rating}"[^\\n]*<span class="card__v2-rating-label">[^<]*</span><span[^>]*data-rating-interval[^>]*></span></button>`));
    }
});

test("review shortcuts respect the current card, enabled controls and answer inputs", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const shortcutsStart = source.indexOf("const handleReviewShortcut =");
    const listenerStart = source.indexOf('dialog.element.addEventListener("keydown"', shortcutsStart);
    const program = source.slice(shortcutsStart, source.indexOf("dialog.element.firstElementChild.addEventListener", shortcutsStart)) +
        source.slice(listenerStart, source.indexOf('dialog.element.setAttribute("tabindex"', listenerStart));
    const compiled = transpileModule(program, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const actions: string[] = [];
    let keydown: (event: object) => void;
    let enabled = true;
    let speechVisible = true;
    const context = {
        closeWaitingActivity: undefined as (() => void) | undefined,
        closeManagementActivity: undefined as (() => void) | undefined,
        managementOpening: false,
        setCurrentDue: () => enabled && !!actions.push("setDue"),
        openManagement: () => actions.push("manage"),
        reinforcement: false,
        completedPending: false,
        inlineSource: undefined as HTMLElement | undefined,
        revealedSources: new Map(),
        startInlineEdit: () => false,
        flashcardV2CurrentCardShortcuts,
        getFlashcardV2ReviewShortcutAction,
        inlineEditing: () => false,
        canUseReviewActions: () => enabled,
        matchHotKey: (key: string, event: KeyboardEvent) => matchShortcut(key, event, {mac: false, keyCodes: {66: "B"}}),
        sourcePanel: false, outlineSourceOpen: false, queue: ["current"], index: 0,
        runCurrentCardAction: (card: string, action: string) => actions.push(card + ":" + action),
        requestPending: false,
        window: {siyuan: {config: {keymap: {general: {} as Record<string, {custom: string}>}}}},
        dialog: {element: {
            addEventListener: (_type: string, listener: typeof keydown) => { keydown = listener; },
            querySelector: (selector: string) => {
                if (selector.includes("read-aloud")) { return speechVisible ? {click: () => actions.push("read-aloud")} : null; }
                if (selector.includes("study-later")) { return {click: () => actions.push("study-later")}; }
                return {
                    classList: {contains: () => selector.includes("finish")},
                    querySelector: () => ({click: () => actions.push("good")}),
                };
            },
        }},
    };
    runInNewContext(compiled, context);
    const send = (key: string, input = false, button = false, options: Partial<KeyboardEvent> = {}) => {
        let prevented = false;
        keydown({
            key, ...options,
            target: {closest: (selector: string) => input && selector.startsWith("input") ||
                button && selector.startsWith("button"), matches: () => input},
            preventDefault: () => { prevented = true; },
            stopPropagation() {},
        });
        return prevented;
    };
    const general = context.window.siyuan.config.keymap.general;
    const shortcut = {keyCode: 66, altKey: true};
    assert.equal(send("b", false, false, shortcut), false);
    for (const action of flashcardV2CurrentCardShortcuts) {
        general[action] = {custom: "⌥B"};
        assert.equal(send("b", true, false, shortcut), false);
        assert.equal(send("b", false, false, {...shortcut, repeat: true}), false);
        assert.equal(send("b", false, false, {...shortcut, isComposing: true}), false);
        enabled = false;
        assert.equal(send("b", false, false, shortcut), false);
        enabled = true;
        context.sourcePanel = true;
        assert.equal(send("b", false, false, shortcut), false);
        context.sourcePanel = false;
        assert.equal(send("b", false, false, shortcut), true);
        assert.deepEqual(actions.splice(0), ["current:" + action]);
        delete general[action];
    }
    assert.equal(send("r", true), false);
    assert.equal(send("z", true), false);
    assert.equal(send("u", true), false);
    assert.equal(send("b", true), false);
    assert.deepEqual(actions, []);
    assert.equal(send("r"), true);
    assert.equal(send("z"), true);
    assert.deepEqual(actions, ["read-aloud", "study-later"]);
    speechVisible = false;
    assert.equal(send("r"), false);
    enabled = false;
    assert.equal(send("z"), false);
    assert.deepEqual(actions, ["read-aloud", "study-later"]);
    context.reinforcement = true;
    context.requestPending = true;
    for (const key of ["2", "k", "s", "4", ";", "f"]) {
        assert.equal(send(key), true);
        assert.equal(send(key, true), false);
    }
    context.requestPending = false;
    assert.equal(send(" ", false, true), false);
    assert.equal(send("Enter", false, true), false);
    assert.equal(send(" "), true);
    assert.deepEqual(actions, ["read-aloud", "study-later", "good"]);
    enabled = true;
    assert.equal(send("u"), true);
    assert.equal(send("b"), true);
    context.managementOpening = true;
    assert.equal(send("u"), false);
    assert.equal(send("b"), false);
    assert.deepEqual(actions.slice(-2), ["setDue", "manage"]);
});

test("the global shortcut filter leaves focused review buttons to their own surface", () => {
    const source = readFileSync("src/boot/globalEvent/commonHotkey.ts", "utf8");
    const start = source.indexOf("export const filterHotkey");
    const end = source.indexOf("// 仅处理以下快捷键操作", start);
    const script = transpileModule(source.slice(start, end).replace("export const", "const") + "return false; }; filterHotkey;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const forwarded: string[] = [];
    const card = {getAttribute: () => "review", querySelector: (): undefined => undefined,
        firstElementChild: {dispatchEvent: (event: {detail: string}) => forwarded.push(event.detail)}};
    const filter = runInNewContext(script, {
        isNotCtrl: () => true,
        document: {getElementById: (): undefined => undefined},
        window: {siyuan: {dialogs: [{element: card}]}},
        Constants: {DIALOG_OPENCARD: "review"},
        CustomEvent: class {
            detail: string;
            constructor(_type: string, options: {detail: string}) { this.detail = options.detail; }
        },
    });
    for (const key of [" ", "Enter", "2", "4"]) {
        let prevented = false;
        const event = {isTrusted: true, key, target: {tagName: "BUTTON", closest: () => card},
            preventDefault: () => { prevented = true; }};
        assert.equal(filter(event), true);
        assert.equal(prevented, false);
        assert.deepEqual(forwarded, []);
    }
    let prevented = false;
    assert.equal(filter({isTrusted: true, key: " ", target: {tagName: "DIV", closest: (): null => null},
        preventDefault: () => { prevented = true; }}), true);
    assert.equal(prevented, true);
    assert.deepEqual(forwarded, [" "]);
});

test("image clicks use the review fullscreen state and reset the image fit", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const setup = source.slice(source.indexOf("const fullscreen = surface.querySelector"), source.indexOf("let outlineSourceOpen ="));
    const script = transpileModule(setup + "\nimageReview;", {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    for (const desktop of [true, false]) {
        let fullscreen = false;
        let resets = 0;
        let click: () => void;
        const review = runInNewContext(script, {
            surface: {
                querySelector: () => desktop ? {setAttribute() {}, addEventListener: (_type: string, listener: () => void) => { click = listener; }} : undefined,
                classList: {contains: () => fullscreen},
            },
            window: {siyuan: {languages: {fullscreen: "Fullscreen", exitFullscreen: "Exit fullscreen"}}},
            restoreFullscreen: undefined,
            setMobileFullscreen: undefined,
            setFullscreen: (_element: object, enabled: boolean) => { fullscreen = enabled; },
            resetFlashcardV2ImageViewport: () => resets++,
        });
        assert.equal(review.openFullscreen(), desktop);
        assert.equal(review.openFullscreen(), false);
        click?.();
        assert.equal(fullscreen, false);
        assert.equal(resets, desktop ? 2 : 0);
    }
});

test("only supported phone bridges toggle the status bar, independently of desktop and image fullscreen", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const resolve = source.slice(source.indexOf("const mobileReviewFullscreen ="), source.indexOf("const flashcardSessionTitle ="));
    const setup = source.slice(source.indexOf("const fullscreen = surface.querySelector"), source.indexOf("let outlineSourceOpen ="));
    const compile = (code: string) => transpileModule(code, {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const bridgeScript = compile(resolve + "\nmobileReviewFullscreen();");
    const sessionScript = compile(setup + "\nimageReview;");
    for (const container of ["android", "ios", "harmony"]) {
        const calls: boolean[] = [];
        const toggle = (enabled: boolean) => calls.push(enabled);
        const siyuan = {config: {system: {container}}, languages: {fullscreen: "Enter", exitFullscreen: "Exit"}};
        const native = {supportsReviewFullscreen: () => true, setReviewFullscreen: toggle};
        const window = {siyuan, JSAndroid: native, JSHarmony: native,
            webkit: {messageHandlers: {setReviewFullscreen: {postMessage: toggle}}}};
        assert.equal(runInNewContext(bridgeScript, {window: {siyuan}}), undefined);
        const tablet = {...native, supportsReviewFullscreen: () => false};
        assert.equal(runInNewContext(bridgeScript, {window: {siyuan, JSAndroid: tablet, JSHarmony: tablet,
            webkit: {messageHandlers: {}}}}), undefined);
        const attrs = new Map<string, string>();
        let click: () => void;
        const button = {
            setAttribute: (key: string, value: string) => attrs.set(key, value),
            querySelector: () => button,
            addEventListener: (_type: string, listener: () => void) => { click = listener; },
        };
        const context = {window, surface: {querySelector: () => button}, restoreFullscreen: undefined as (() => void) | undefined,
            setMobileFullscreen: runInNewContext(bridgeScript, {window}), resetFlashcardV2ImageViewport: () => {}};
        const review = runInNewContext(sessionScript, context);
        assert.equal(review.openFullscreen(), false);
        click();
        assert.equal(attrs.get("aria-label"), "Exit");
        assert.equal(attrs.get("aria-pressed"), "true");
        assert.equal(attrs.get("xlink:href"), "#iconFullscreenExit");
        click();
        assert.equal(context.restoreFullscreen, undefined);
        click();
        context.restoreFullscreen?.();
        assert.equal(attrs.get("aria-label"), "Enter");
        assert.equal(attrs.get("aria-pressed"), "false");
        assert.equal(attrs.get("xlink:href"), "#iconFullscreen");
        assert.deepEqual(calls, [true, false, true, false]);
    }
});

test("Escape prioritizes a dialog or source panel before leaving review fullscreen after focus is lost", () => {
    const source = readFileSync("src/boot/globalEvent/keydown.ts", "utf8");
    const start = source.indexOf("const topDialog = window.siyuan.dialogs");
    const dispatch = transpileModule("(event => {\n" + source.slice(start, source.indexOf("// remove blockpopover", start)) + "})",
        {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    for (const mode of ["dialog", "tab", "split", "window"]) {
        let fullscreen = true;
        const results: string[] = [];
        const toggle = {click: () => { fullscreen = false; results.push("fullscreen"); }, focus: () => results.push("focus")};
        const surface = {closest: (): null => null, classList: {contains: () => false}, querySelector: () => toggle, contains: () => true};
        const querySelector = () => fullscreen ? surface : null;
        const dialogs: {element: {querySelector: () => typeof surface | null, matches: () => boolean}, destroy: () => void}[] =
            mode === "dialog" ? [{element: {querySelector, matches: () => false}, destroy: () => { results.push("review"); }}] : [];
        const panels = [{targetElement: {}, element: {getAttribute: () => "false", hasAttribute: () => false},
            destroy: () => { panels.pop(); results.push("panel"); }}];
        dialogs.push({element: {querySelector: () => null, matches: () => false}, destroy: () => { dialogs.pop(); results.push("popup"); }});
        const escape = runInNewContext(dispatch, {window: {siyuan: {dialogs, blockPanels: panels}}, document: {querySelector}});
        const event = {repeat: false, preventDefault() {}};
        escape(event);
        escape(event);
        escape({...event, repeat: true});
        escape(event);
        escape(event);
        assert.deepEqual(results, ["popup", "panel", "fullscreen", "focus", ...(mode === "dialog" ? ["review"] : [])]);
    }
});

test("Escape exits the active review editor and leaves content-editing keys to the editor", () => {
    const source = readFileSync("src/boot/globalEvent/keydown.ts", "utf8");
    const start = source.indexOf("const topDialog = window.siyuan.dialogs");
    const dispatch = transpileModule("(event => {\n" + source.slice(start, source.indexOf("// remove blockpopover", start)) + "})",
        {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    for (const editing of ["inline", "panel"]) {
        const results: string[] = [];
        const control = {click: () => results.push("inline")};
        const review = {matches: () => true, contains: () => true,
            querySelector: () => editing === "inline" ? {querySelector: () => control} : undefined};
        const dialogs = [{element: review, destroy: () => { results.push("review"); }}];
        const blockPanels = editing === "panel" ? [{element: {hasAttribute: () => true, contains: () => true},
            destroy: () => { results.push("panel"); }}] : [];
        const escape = runInNewContext(dispatch, {window: {siyuan: {dialogs, blockPanels}}, document: {activeElement: {}}});
        const event = {repeat: false, target: {closest: () => true}, preventDefault() {}};
        escape(event);
        assert.deepEqual(results, []);
        escape({...event, target: {closest: () => false}});
        assert.deepEqual(results, [editing]);
    }
});

test("the save shortcut uses the primary modifier and yields to composition or a child editor", () => {
    const source = readFileSync("src/card/flashcardV2Form.ts", "utf8");
    const start = source.indexOf("export const bindFlashcardV2EditorSaveKey =");
    const code = transpileModule(source.slice(start, source.indexOf("export const createFlashcardV2DisclosureTitle", start))
        .replace("export const", "const") + "\nbindFlashcardV2EditorSaveKey(element, save);",
    {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    let eventHandler: (event: object) => void;
    let saves = 0;
    let child = false;
    const element = {
        addEventListener: (_event: string, listener: typeof eventHandler, capture: boolean) => {
            assert.equal(capture, true);
            eventHandler = listener;
        },
        removeEventListener: () => { eventHandler = undefined; },
    };
    const release = runInNewContext(code, {element, save: () => saves++,
        window: {siyuan: {}}, document: {querySelector: () => child}});
    const plain = {key: "Enter", repeat: false, ctrlKey: false, metaKey: false, preventDefault() {}, stopPropagation() {}};
    eventHandler(plain);
    eventHandler({...plain, ctrlKey: true, isComposing: true});
    eventHandler({...plain, ctrlKey: true, keyCode: 229});
    eventHandler({...plain, ctrlKey: true, shiftKey: true});
    child = true;
    eventHandler({...plain, ctrlKey: true});
    assert.equal(saves, 0);
    child = false;
    eventHandler({...plain, ctrlKey: true});
    eventHandler({...plain, metaKey: true});
    assert.equal(saves, 2);
    release();
    assert.equal(eventHandler, undefined);
});

test("mobile review edits a single source on double-tap and desktop keeps single-click editing", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf('dialog.element.addEventListener("dblclick"');
    const end = source.indexOf("if (target.closest('[data-type=\"retry-skip\"]", start);
    assert.ok(start >= 0 && end > start);
    const script = transpileModule(source.slice(start, end) + "});", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const mobile of [false, true]) {
        const listeners: Record<string, (event: unknown) => void> = {};
        const inlineSource = {id: "single"};
        const other = {id: "other"};
        const edits: object[] = [];
        const state = {
            dialog: {element: {addEventListener: (name: string, handler: (event: unknown) => void) => { listeners[name] = handler; }}},
            mobile, inlineSource, revealedSources: new Map<object, string>(), closeWaitingActivity: false,
            inlineEditing: () => false, sourcePanel: false, isFlashcardV2InlineEditClick: () => true,
            startInlineEdit: (item = inlineSource) => { edits.push(item); return true; },
        };
        runInNewContext(script, state);
        const event = {target: {closest: (query: string) => query === "[data-flashcard-reference]" ? other : null},
            preventDefault() {}};
        listeners.click(event);
        assert.equal(edits.length, mobile ? 0 : 1);
        listeners.dblclick(event);
        assert.deepEqual(edits, [inlineSource]);
        state.inlineSource = undefined;
        listeners.dblclick(event);
        assert.equal(edits.length, 1);
        state.revealedSources.set(other, "other");
        listeners.dblclick(event);
        assert.equal(edits[1], other);
    }
});

test("clicking the review surface dismisses the source editor only after saving", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("if (sourcePanel && !target.closest");
    const end = source.indexOf("if (!mobile && inlineSource && isFlashcardV2InlineEditClick", start);
    assert.ok(start >= 0 && end > start);
    const script = transpileModule(`(async () => {${source.slice(start, end)}\nreturn true;})()`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const relatedAction of [false, true]) {
        let save: () => void;
        const state = {
            sourcePanel: {close: () => new Promise<void>(resolve => { save = resolve; })},
            target: {closest: (selector: string) => selector.startsWith("[data-rating]") && relatedAction},
            requestPending: false,
            sessionFinished: false,
        };
        const closed = runInNewContext(script, state) as Promise<boolean | undefined>;
        assert.equal(state.requestPending, true);
        save();
        assert.equal(await closed, relatedAction ? true : undefined);
        assert.equal(state.requestPending, false);
    }
});

test("review footer and toolbar adapt to the panel rather than clipping inside a split", () => {
    const styles = readFileSync("src/assets/scss/business/_card.scss", "utf8");
    assert.match(styles, /&__v2-session\s*\{\s*container: flashcard-review \/ inline-size;/);
    const compact = styles.slice(styles.indexOf("@container flashcard-review (max-width: 480px)"),
        styles.indexOf("@container flashcard-review (max-width: 350px)"));
    assert.match(compact, /\.card__v2-session-heading\s*\{\s*flex: 1 1 11rem;/);
    assert.match(compact, /\.card__v2-session-actions\s*\{\s*flex-wrap: wrap;[\s\S]*?flex-basis: calc\(50% - 4px\)/);
    assert.match(styles, /@container flashcard-review \(max-width: 350px\)\s*\{\s*\.card__v2-session-toolbar\s*\{\s*flex-wrap: wrap;/);
    assert.match(styles, /&__v2-rating-label,\s*&__v2-rating-interval\s*\{\s*display: block;/);
});

test("real waiting completion chain clears the previous locate target and invalidates its pending response", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const completion = source.slice(source.indexOf("const showCompletion ="), source.indexOf("const nextCard ="));
    const waiting = source.slice(source.indexOf("const showWaiting ="), source.indexOf("const openWaitingActivity ="));
    const actions = source.slice(source.indexOf("const sessionCompletionActions ="), source.indexOf("const sessionCompletionContent ="));
    assert.ok(completion.includes("setFlashcardLocateBlockID(dialog.element)"));
    const script = transpileModule(`${actions}\n${completion}\n${waiting}\nshowWaiting(due);`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    for (const due of [0, 61000]) {
        const attributes = new Map<string, string>();
        const label = {textContent: ""};
        const hidden = {classList: {add: () => {}}};
        const front = {innerHTML: "", className: "", classList: {remove() {}}, querySelector: () => label};
        const completionClasses = new Set<string>();
        const content = {classList: {add: (name: string) => completionClasses.add(name)}, querySelector: (selector: string) =>
            selector === "[data-flashcard-front]" ? front : hidden};
        const element = {
            getAttribute: (name: string) => attributes.get(name) || null,
            setAttribute: (name: string, value: string) => attributes.set(name, value),
            removeAttribute: (name: string) => attributes.delete(name),
            querySelector: (selector: string) => selector === ".card__block" ? content :
                selector === "[data-flashcard-front]" ? front :
                    selector === "[data-flashcard-wait]" ? label :
                        selector === "[data-flashcard-count]" ? {textContent: ""} :
                        selector === ".card__v2-session-host" ? null : hidden,
        };
        const previousBlock = "synthetic-previous-source";
        setFlashcardLocateBlockID(element, previousBlock);
        assert.equal(isCurrentFlashcardLocateTarget(element, previousBlock, element), true);
        let outlineResets = 0;
        let waitingClears = 0;
        let restores = 0;
        const globals: Record<string, unknown> = {
            setMobileFullscreen: due ? () => {} : undefined, restoreFullscreen: () => { restores++; },
            due, queue: [{}], index: 0, completedPending: false, renderPending: false, renderGeneration: 7,
            options: {reviewMode: "normal"}, reinforcement: false, waitingForLearning: false,
            bookmarkReview: () => {}, selectFlashcardV2LearnAhead: () => 0, escapeHtml,
            requestPending: false, waitingTimer: undefined,
            dialog: {element}, setFlashcardLocateBlockID, revealController: undefined,
            surface: {classList: {add: (name: string) => completionClasses.add(name)}},
            outline: {update: () => { outlineResets++; }}, clearWaiting: () => { waitingClears++; },
            closeFlashcardPathPanels() {},
            setReviewActionsEnabled: () => {}, reviewProgress: () => ({}), reviewCounter: {update: () => {}},
            sessionCompletionContent: () => "Completed", weakCards: {cards: () => ["weak"]},
            updatePendingEditCount: () => {},
            nextCard: () => assert.fail("not due yet"), Date: {now: () => 1000},
            window: {setInterval: () => 1, siyuan: {config: {readonly: false}, languages: {
                flashcardRetryWeak: "Retry ${count}", flashcardLearnAhead: "Study ahead", nextRound: "Next round",
                flashcardFinishSession: "Finish", loading: "Loading", flashcardWaitingDue: "Next in ${time}",
            }}},
        };
        runInNewContext(script, globals);
        assert.equal(getFlashcardLocateBlockID(element), "");
        assert.equal(isCurrentFlashcardLocateTarget(element, previousBlock, element), false);
        assert.equal(outlineResets, 1);
        assert.equal(waitingClears, 1);
        assert.equal(restores, due ? 1 : 0);
        assert.ok(completionClasses.has("card__v2-session--complete"));
        assert.ok(completionClasses.has("card__v2-session-content--complete"));
        assert.equal(globals.renderGeneration, 8);
        assert.equal(globals.completedPending, false);
        assert.equal(globals.renderPending, true);
        assert.equal(globals.index, 1);
        assert.ok(front.innerHTML.includes("<span data-flashcard-wait></span>"));
        assert.match(front.innerHTML, /card__v2-completion-actions/);
        assert.match(front.innerHTML, /data-type="finish"/);
        assert.equal(front.innerHTML.includes('data-type="learn-ahead"'), Boolean(due));
        assert.equal(front.innerHTML.includes('data-type="next-round"'), Boolean(due));
        assert.equal(front.innerHTML.includes('data-type="practice-weak"'), Boolean(due));
        assert.equal(label.textContent, due ? "Next in 1:00" : "Loading");
    }
});

test("v2 completion explains normal eligibility and keeps the finish and practice actions", () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const sessionCompletionActions =");
    const end = source.indexOf("const sessionContent =", start);
    assert.ok(start > 0 && end > start);
    const script = transpileModule(`${source.slice(start, end)}\nsessionCompletionContent(mode, {weakCount});`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const mode of ["normal", "reinforcement"]) {
        for (const weakCount of [0, 2]) {
            const html = runInNewContext(script, {mode, weakCount, escapeHtml,
                window: {siyuan: {languages: {
                    noDueCard: "OLD_ALL_DONE", flashcardNoEligibleCards: "No cards <now>",
                    flashcardNoEligibleCardsTip: "Eligibility <rules>", flashcardReviewReinforcementTip: "Practice tip",
                    flashcardRetryWeak: "Retry ${count}", flashcardPendingEdits: "Pending", flashcardFinishSession: "Finish",
                }}},
            }) as string;
            assert.ok(html.includes(escapeHtml("No cards <now>")));
            assert.equal(html.includes(escapeHtml("Eligibility <rules>")), mode === "normal");
            assert.doesNotMatch(html, /OLD_ALL_DONE/);
            assert.match(html, /data-type="pending-edits"/);
            assert.match(html, /data-type="finish"/);
            assert.doesNotMatch(html, /data-type="next-round"/);
            assert.doesNotMatch(html, /data-type="undo-review"/);
            assert.equal(html.includes('data-type="practice-weak"'), weakCount > 0);
            assert.equal(html.includes("Practice tip"), weakCount > 0);
        }
    }
    const blocked = runInNewContext(transpileModule(`${source.slice(start, end)}
        sessionCompletionContent("normal", {conflictBlocked: true});`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText, {escapeHtml, window: {siyuan: {languages: {
        flashcardManageCards: "Manage <cards>", conflict: "Conflict", flashcardReviewConflictBlocked: "Blocked. See ${path}",
        flashcardNoEligibleCards: "Empty", flashcardNoEligibleCardsTip: "Rules",
    }}}}) as string;
    assert.ok(blocked.includes(escapeHtml("Blocked. See Manage <cards> - Conflict")));
    assert.doesNotMatch(blocked, /Empty|Rules/);
    for (const limited of [false, true]) {
        const completed = runInNewContext(transpileModule(`${source.slice(start, end)}
            sessionCompletionContent("normal", {nextRound: true, presetDailyLimited: limited});`, {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText, {limited, escapeHtml, window: {siyuan: {languages: {
            flashcardRoundComplete: "Round complete", flashcardPresetDailyLimited: "Daily limit",
            flashcardNoEligibleCards: "Empty", flashcardNoEligibleCardsTip: "Rules", nextRound: "Next round",
        }}}}) as string;
        assert.ok(completed.includes(limited ? "Daily limit" : "Round complete"));
        assert.doesNotMatch(completed, /Empty|Rules/);
        assert.match(completed, /data-type="next-round"/);
    }
    assert.match(source, /sessionCompletionContent\(options.reviewMode, \{presetDailyLimited: initiallyLimited, conflictBlocked}\)/);
    assert.match(source, /response\?\.data\?\.migrationLimitConflict && !mount\?\.signal.aborted/);
    assert.match(source, /showMessage\(sessionConflictMessage\(window.siyuan.languages.flashcardMigrationLimitConflict\)/);
    assert.match(source, /sessionCompletionContent\(options.reviewMode, \{weakCount, presetDailyLimited: queueHasDailyLimit\(\), nextRound}\)/);
});

test("next round ends a resumed review once and reopens the same scope after disposal", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const options = source.slice(source.indexOf("const checkpointOptions ="), source.indexOf("let replacement:"));
    const start = source.indexOf("const practiceWeak =");
    const handler = source.slice(start, source.indexOf("if (target.closest('[data-type=\"read-aloud\"]'))", start));
    const script = transpileModule(`${options}\n() => { ${handler} };`, {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    for (const waiting of [true, false]) {
        const scope = {reviewMode: "normal", reviewSetIDs: ["a", "b"], normalOrder: "due", query: {version: 1}};
        const requests: Array<{success: () => void, resolve: () => void}> = [];
        const reopened: unknown[][] = [];
        const mount = {};
        let disposed: () => void;
        let ended = 0;
        const context = {
            app: {}, sessionID: "old", reviewSetID: "deck", name: "Name", options: {...scope, resumeSessionID: "old"},
            waitingForLearning: waiting, completedPending: !waiting, reinforcement: false,
            sessionFinished: false, requestPending: false, reviewDisposed: false,
            window: {siyuan: {config: {readonly: true}}},
            target: {closest: (selector: string) => selector === '[data-type="next-round"]'},
            trackReviewWrite: (operation: Promise<void>) => operation,
            finishSession: (id: string, status: string, success: () => void) => {
                assert.deepEqual([id, status], ["old", "completed"]);
                return new Promise<void>(resolve => requests.push({success, resolve}));
            },
            emitSessionEnded: () => { ended++; },
            dialog: {mount, dispose: (callback: () => void) => { disposed = callback; }},
            openFlashcardV2ReviewSession: (...args: unknown[]) => reopened.push(args.slice(0, 5)),
        };
        const click = runInNewContext(script, context);
        click();
        assert.equal(requests.length, 0);
        context.window.siyuan.config.readonly = false;
        click();
        click();
        assert.equal(requests.length, 1);
        requests[0].resolve();
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(typeof disposed, "undefined");
        click();
        requests[1].success();
        requests[1].resolve();
        assert.equal(ended, 1);
        assert.equal(reopened.length, 0);
        disposed();
        assert.deepEqual(structuredClone(reopened), [[{}, "deck", "Name", scope, mount]]);
    }
});

test("undo walks this session's ratings in reverse and retries the same event after a failure", async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const undoPreviousRating =");
    const end = source.indexOf("let movingReview", start);
    const script = transpileModule(source.slice(start, end) + "\nundoPreviousRating;", {
        compilerOptions: {target: ScriptTarget.ES2021},
    }).outputText;
    const queue = ["first", "second", "sibling"].map(id => ({card: {id}, sessionCard: {status: "reviewed"}, reviewState: {}}));
    queue[2].sessionCard.status = "skipped";
    const history = [{cardID: "first", eventID: "review-1"}, {cardID: "second", eventID: "review-2", previousRating: "again"}];
    const events: string[] = [];
    const rendered: number[] = [];
    const operations: string[] = [];
    const requests: Array<{success: () => void, resolve: () => void}> = [];
    let serial = 0;
    const context = {
        queue, reviewHistory: history, undoRequest: undefined as object | undefined, undoButton: {disabled: false},
        sessionID: "round", reviewSetID: "deck", options: {reviewMode: "normal"}, reinforcement: false, app: {}, index: 2,
        requestPending: false, sessionFinished: false, completedPending: true, dismissLeechNotice: () => {},
        reviewDisposed: false, trackReviewWrite: (operation: Promise<unknown>) => operation,
        window: {siyuan: {config: {readonly: false}}},
        genUUID: () => String(++serial),
        invalidateUndo: () => assert.fail("all rated cards are in the queue"),
        weakCards: {restore(id: string, previous: string) {
            if (id === "second") { assert.equal(previous, "again"); }
        }},
        updateUndoButton: () => { context.undoButton.disabled = context.requestPending || history.length === 0; },
        renderCurrent: () => rendered.push(context.index),
        emitFlashcardV2Lifecycle: (_app: unknown, type: string, detail: {reviewEventID: string}) => {
            assert.equal(type, "flashcard-review-undone");
            events.push(detail.reviewEventID);
        },
        fetchPost: (url: string, data: {operationID: string, cardID: string}, cb: (response: object) => void) => {
            assert.equal(url, "/api/flashcard/undoReview");
            operations.push(data.operationID);
            return new Promise<void>(resolve => requests.push({resolve, success: () => cb({data: {
                sessionCard: {status: "queued"}, restoredState: {due: 42},
                restoredSessionCardIDs: data.cardID === "second" ? ["sibling"] : [],
            }})}));
        },
    };
    const undo = runInNewContext(script, context);
    const failed = undo();
    assert.equal(context.undoButton.disabled, true);
    assert.equal(undo(), undefined);
    requests[0].resolve();
    await failed;
    assert.equal(history.length, 2);
    const second = undo();
    requests[1].success();
    requests[1].resolve();
    await second;
    assert.equal(queue[2].sessionCard.status, "queued");
    assert.equal(context.undoButton.disabled, false);
    const first = undo();
    requests[2].success();
    requests[2].resolve();
    await first;
    assert.deepEqual(operations, ["1", "1", "2"]);
    assert.deepEqual(events, ["review-2", "review-1"]);
    assert.deepEqual(rendered, [1, 0]);
    assert.equal(context.undoButton.disabled, true);
    assert.equal(undo(), undefined);
});

test("tab breadcrumbs omit first-block duplicates and conceal short marks in derived and explicit tab titles", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const source = readFileSync("src/card/flashcardV2Session.ts", "utf8");
    const start = source.indexOf("const flashcardV2PlainText =");
    const end = source.indexOf("const closeFlashcardPathPanels", start);
    const program = transpileModule(source.slice(start, end), {compilerOptions: {target: ScriptTarget.ES2021}}).outputText;
    const out = await runBrowserCase(async ({program}) => {
        const tab = (id: string, title: string, first: string) =>
            `<div data-type="NodeTabItem" data-node-id="${id}"><div class="tab-item-info">${title}</div><div class="tab-item-content">
            <div data-type="NodeParagraph" data-node-id="${first}">Capital <span data-type="mark">BJ</span></div></div></div>`;
        const blocks = {duplicate: tab("duplicate", "", "source"), derived: tab("derived", "", "earlier"),
            named: tab("named", 'Topic <span data-type="mark">BJ</span>', "source")};
        const paths = ["duplicate", "derived", "named"].map(id => ({id, type: "NodeTabItem", name: id === "named" ? "Topic BJ" : "Capital BJ"}));
        const breadcrumb = document.createElement("div");
        const render = new Function("fetchPost", "escapeHtml", "escapeAriaLabel", "escapeAttr",
            "breadcrumbArrow", "breadcrumbItemContents", "closeFlashcardPathPanels", program + "\nreturn renderFlashcardV2Context;")(
            (url: string, _request: object, cb: (value: object) => void) => cb({data: url.endsWith("getBlockBreadcrumb") ?
                [{id: "doc", type: "NodeDocument", name: "Notes"}, ...paths] : blocks}),
            (value: string) => value, (value: string) => value, (value: string) => value, "",
            (item: {name: string}) => item.name, () => {});
        Object.assign(window, {siyuan: {config: {editor: {}}, languages: {}}});
        const unlock = render({source: {sourceType: "cloze"}, template: {contextPolicy: {breadcrumb: true, documentTitle: true}}},
            "source", [], ["BJ"], {}, document.createElement("div"), breadcrumb, () => true);
        if (breadcrumb.textContent.includes("BJ") || !breadcrumb.textContent.includes("Capital") ||
            !breadcrumb.textContent.includes("Topic") || breadcrumb.querySelector('[data-id="duplicate"]')) {
            throw Error("Concealed tab breadcrumb leaked or lost its context");
        }
        unlock();
        if (!breadcrumb.textContent.includes("Capital BJ") || !breadcrumb.textContent.includes("Topic BJ") ||
            breadcrumb.querySelector('[data-id="duplicate"]')) { throw Error("Revealed tab breadcrumb"); }
        return "verified";
    }, {program});
    assert.match(out, /verified/);
});

test("keyboard shortcuts keep the review shell unoutlined and Tab reveals the focused control tooltip", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const tooltipSource = transpileModule(readFileSync("src/dialog/tooltip.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const css = compile("src/assets/scss/base.scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async ({tooltipSource}, css) => {
        const style = document.head.appendChild(document.createElement("style"));
        style.textContent = css + ":root { --b3-theme-primary: #5371a8; }";
        document.body.innerHTML = `<div id="tooltip" class="fn__none"></div><div id="review" data-flashcard-v2-review tabindex="-1">
<div class="card__v2-session"><button class="block__icon ariaLabel" aria-label="Undo" data-tooltip-shortcut="P / Q">Undo</button>
<button>Other</button></div></div>`;
        const exports = {} as typeof import("../dialog/tooltip");
        const modules: Record<string, unknown> = {
            "../util/escape": {escapeHtml: String},
            "../util/functions": {isMobile: () => false},
            "../plugin/EventBusCore": {emitToPlugins: () => {}, forEachPluginSubscriber: () => {}},
            "../util/hoverInput": {isTouchHoverInput: () => false},
        };
        new Function("exports", "require", tooltipSource)(exports, (name: string) => modules[name]);
        Object.assign(window, {siyuan: {}, DOMPurify: {sanitize: (text: string) => text}});
        const review = document.getElementById("review");
        exports.bindKeyboardTooltips(review);
        review.focus();
        return "ready";
    }, {tooltipSource}, css, {interact: async window => {
        const key = (keyCode: string) => {
            window.webContents.sendInputEvent({type: "keyDown", keyCode});
            window.webContents.sendInputEvent({type: "keyUp", keyCode});
        };
        const wait = () => new Promise(resolve => setTimeout(resolve, 55));
        key("U");
        await wait();
        const outline = await window.webContents.executeJavaScript("getComputedStyle(document.getElementById('review')).outlineStyle");
        if (outline !== "none") { throw Error("Review shell displays a focus outline"); }
        key("Tab");
        await wait();
        const focus = await window.webContents.executeJavaScript(`({
            label: document.activeElement.getAttribute('aria-label'),
            outline: getComputedStyle(document.activeElement).outlineStyle,
            tooltip: document.getElementById('tooltip').textContent,
            hidden: document.getElementById('tooltip').classList.contains('fn__none')
        })`);
        if (focus.label !== "Undo" || focus.outline !== "solid" || focus.hidden || !focus.tooltip.includes("P / Q")) {
            throw Error(JSON.stringify(focus));
        }
        key("Tab");
        await wait();
        if (!await window.webContents.executeJavaScript("document.getElementById('tooltip').classList.contains('fn__none')")) {
            throw Error("Tooltip remained after focus moved");
        }
        return "verified";
    }});
    assert.match(result, /verified/);
});
