import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, isVariableStatement, ModuleKind, ScriptTarget, transpileModule, type Node,
    type VariableStatement} from "../testSupport/typescript.mjs";
import {canRunBrowser, runBrowserCase} from "../datePicker/test/browser";
import {loadModule} from "../testSupport/loadModule";

const source = readFileSync("src/card/flashcardV2.ts", "utf8");
const quickDeckID = "20230218211946-2kw8jgx";
const defaultName: string = JSON.parse(readFileSync("appearance/langs/zh-CN.json", "utf8")).default;
const {getFlashcardDeckDisplayName} = loadModule<typeof import("./flashcardDeckName")>("src/card/flashcardDeckName.ts", {
    require: () => ({Constants: {QUICK_DECK_ID: quickDeckID}}),
    window: {siyuan: {languages: {default: defaultName}}},
});

test("membership labels describe adding existing cards without changing operation values", () => {
    const membership = source.slice(source.indexOf("const openFlashcardV2Membership ="),
        source.indexOf("const basicSourceDirection ="));
    assert.match(membership, /<option value="include">/);
    assert.match(membership, /<option value="exclude">/);
    assert.match(membership, /<option value="automatic">/);
    assert.match(membership, /saveFlashcardV2Membership\(decks, cardIDs, mode,/);
});
const render = (summary?: {cards: number, due: number, included: number, excluded: number},
    deck: {name: string, legacyDeckID?: string} = {name: "<Set>"}) => {
    const snippet = source.slice(source.indexOf("const renderReviewSet ="),
        source.indexOf("const loadFlashcardV2ReviewSetSummaries ="));
    const script = transpileModule(`${snippet}\nrenderReviewSet(revision, summary);`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    return runInNewContext(script, {
        window: {siyuan: {config: {}, languages: new Proxy({}, {get: (_, key) => String(key)})}},
        escapeAttr: (value: string) => value,
        escapeHtml: (value: string) => value.replace(/</g, "&lt;"),
        revision: {entityID: "set", revisionID: "revision", payload: {...deck, defaultReviewMode: "normal"}},
        getFlashcardDeckDisplayName,
        summary,
    }) as string;
};

test("only the built-in deck's original name is localized in the deck list", () => {
    assert.ok(render(undefined, {name: "Built-in Deck", legacyDeckID: quickDeckID}).includes(`>${defaultName}</button>`));
    assert.match(render(undefined, {name: "Built-in Deck", legacyDeckID: "custom"}), />Built-in Deck<\/button>/);
    assert.match(render(undefined, {name: "Built-in Deck"}), />Built-in Deck<\/button>/);
    assert.match(render(undefined, {name: "My deck", legacyDeckID: quickDeckID}), />My deck<\/button>/);
});

test("saving the default deck keeps its original stored name unless the name is edited", () => {
    const start = source.indexOf("const openFlashcardV2ReviewSetEditor =");
    const fields = source.indexOf("const current = revision?.payload;", start);
    const displayName = source.slice(fields, source.indexOf("const filters =", fields));
    const save = source.indexOf("const name =", fields);
    const payload = source.slice(save, source.indexOf("const operation = operationFor(payload);", save));
    const script = transpileModule(`${displayName}\n${payload}\n[displayName, payload.name];`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const revision = {payload: {name: "Built-in Deck", legacyDeckID: quickDeckID}};
    for (const [value, storedName] of [[defaultName, "Built-in Deck"], ["My deck", "My deck"]]) {
        const result = runInNewContext(script, {
            revision, getFlashcardDeckDisplayName, entityID: "set", filterElements: [],
            queryEnabled: {checked: false}, order: {value: "priorityDue"}, mode: {value: "normal"},
            dialog: {element: {querySelector: () => ({value})}},
        });
        assert.deepEqual(Array.from(result), [defaultName, storedName]);
    }
});

test("review-set counts have visible labels rather than ambiguous added/removed numbers", () => {
    const html = render({cards: 42, due: 7, included: 111, excluded: 222});
    assert.match(html, />riffCard 42<\/span>/);
    assert.match(html, />flashcardDueCard 7<\/span>/);
    assert.doesNotMatch(html, /111|222/);
    assert.doesNotMatch(render(), />riffCard \d/);
});

test("review-set actions remain visible and use native keyboard-activatable buttons", () => {
    const html = render();
    for (const action of ["cards", "review", "statistics", "edit", "delete"]) {
        assert.match(html, new RegExp(`<button type="button" data-type="${action}"`));
    }
    assert.doesNotMatch(html, /b3-list-item--hide-action/);
    assert.match(html, /&lt;Set>/);
    assert.match(source, /type === "cards" \|\|/);
    const css = readFileSync("src/assets/scss/business/_card.scss", "utf8");
    assert.match(css, /\.card__v2-review-set\s*\{\s*flex-wrap: wrap;/);
    assert.match(css, /> button:focus-visible\s*\{\s*@include mixin\.focus-ring\(2px, -2px\)/);
});

test("summary refresh restores the focused action without stealing focus outside the row", () => {
    const file = createSourceFile("flashcardV2.ts", source);
    const findRefreshReviewSet = (node: Node): VariableStatement | undefined => {
        if (isVariableStatement(node) && node.declarationList.declarations.some(declaration =>
            declaration.name.getText(file) === "refreshReviewSet")) {
            return node;
        }
        return node.forEachChild(findRefreshReviewSet);
    };
    const statement = findRefreshReviewSet(file);
    assert.ok(statement);
    const snippet = statement.getText(file);
    const script = transpileModule(`${snippet}\nrefreshReviewSet(revision);`, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    for (const inside of [true, false]) {
        let focused = "";
        let replaced = false;
        const oldItem = {
            dataset: {id: "set"}, contains: () => inside, querySelector: () => ({checked: true}),
            set outerHTML(_value: string) { replaced = true; },
        };
        const newItem = {
            dataset: {id: "set"},
            querySelector: (selector: string) => ({focus: () => { focused = selector; }}),
        };
        runInNewContext(script, {
            document: {activeElement: {dataset: {type: "review"}}},
            dialog: {element: {querySelectorAll: () => [replaced ? newItem : oldItem]}},
            revision: {entityID: "set"}, summaries: new Map([["set", {cards: 2, due: 1}]]),
            renderReviewSet: (_revision: unknown, summary: {cards: number, due: number}, checked: boolean) => {
                assert.equal(checked, true);
                assert.deepEqual(summary, {cards: 2, due: 1});
                return "row";
            },
        });
        assert.ok(replaced);
        assert.equal(focused, inside ? '[data-type="review"]' : "");
    }
});

test("advanced source choices reuse keyboard-accessible picker controls", () => {
    const picker = source.slice(source.indexOf("const openFlashcardV2AdvancedSourcePicker ="),
        source.indexOf("export const openFlashcardV2AdvancedSource ="));
    assert.match(picker, /card__v2-review-picker/);
    assert.match(picker, /<li><button type="button" data-type="newAdvancedSource"/);
    assert.match(picker, /<li><button type="button" data-candidate-index=/);
    assert.doesNotMatch(picker, /<li data-(?:type|candidate-index)=/);
    assert.match(picker, /closest<HTMLElement>\("\[data-type='newAdvancedSource'\], \[data-candidate-index\]"\)/);
});

test("creating a deck keeps the selection and waits for membership confirmation", {
    skip: !canRunBrowser, timeout: 45000,
}, async () => {
    const snippet = source.slice(source.indexOf("const filterFlashcardDecks ="), source.indexOf("const renderReviewSet =")) +
        source.slice(source.indexOf("const flashcardDeckChoice ="),
        source.indexOf("const basicSourceDirection ="));
    const result = await runBrowserCase(async (data) => {
        const languages = JSON.parse(data.languages);
        const element = document.body.appendChild(document.createElement("div"));
        const submissions: unknown[][] = [];
        let save: (revision: unknown, canContinue: boolean) => void;
        let opened = 0;
        let closed = 0;
        const handlers = {
            window: {siyuan: {config: {lang: "en"}, languages}},
            isMobile: () => false,
            Dialog: class {
                element = element;
                constructor(options: {content: string}) { element.innerHTML = options.content; }
                destroy() { closed++; }
            },
            flashcardV2ManagementBatchSize: 200,
            createFlashcardV2MembershipSubmission: () => ({submit: (...args: unknown[]) => {
                submissions.push(args.slice(0, 3));
                return true;
            }}),
            submitFlashcardV2Form: (_element: HTMLElement, submit: () => void) => submit(),
            readFlashcardV2Revision: (revision: unknown) => revision,
            isFlashcardReviewSet: () => true, sortFlashcardDecks: (items: unknown[]) => items,
            getFlashcardDeckDisplayName: (deck: {name: string}) => deck.name,
            escapeAttr: (value: string) => value,
            escapeHtml: (value: string) => value.replaceAll("<", "&lt;"),
            addClearButton() {},
            openFlashcardV2ReviewSetEditor: (_revision: unknown, callback: typeof save, initialName: string) => {
                if (initialName !== "<New>") { throw Error("Missing initial name"); }
                opened++;
                save = callback;
            },
        };
        for (const existing of [false, true]) {
            const entities = existing ? [{entityID: "old", payload: {name: "Old"}}] : [];
            const fetchSyncPost = async () => ({code: 0, data: {entities, cards: [{card: {id: "a"}}, {card: {id: "b"}}]}});
            await new Function(...Object.keys(handlers), "fetchSyncPost", data.script)(...Object.values(handlers), fetchSyncPost);
            const search = element.querySelector<HTMLInputElement>("[data-deck-search]");
            const type = (value: string) => {
                search.value = value;
                search.dispatchEvent(new Event("input"));
            };
            const mode = element.querySelector<HTMLSelectElement>('[data-type="mode"]');
            const create = element.querySelector<HTMLButtonElement>('[data-type="createDeck"]');
            const [, confirm] = element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action button");
            if (confirm.disabled === existing || mode.disabled === existing || !create.disabled) { throw Error("Invalid initial state"); }
            mode.value = "automatic";
            mode.dispatchEvent(new Event("change"));
            type("oL");
            if (create.disabled !== existing) { throw Error("Partial match"); }
            type(" <New> ");
            if (confirm.disabled === existing || create.disabled) { throw Error("Hidden selection"); }
            const before = opened;
            create.click();
            create.click();
            await Promise.resolve();
            if (opened !== before + 1) { throw Error("Duplicate editor"); }
            const revision = {entityID: "new", payload: {name: "<New>"}};
            save(revision, false);
            if (!!element.querySelector("[data-deck-choice]:checked") !== existing) { throw Error("Late save changed selection"); }
            save(revision, true);
            const decks = element.querySelectorAll<HTMLInputElement>("[data-deck-choice]");
            if (existing) {
                const count = element.querySelector("[data-deck-count]");
                type("new");
                if (!decks[1].checked || !decks[1].parentElement.classList.contains("fn__none") ||
                    count.textContent !== "Decks · 2 selected" || !mode.options[2].disabled) { throw Error("Lost hidden selection"); }
                type("");
                decks[1].click();
                mode.value = "automatic";
                mode.dispatchEvent(new Event("change"));
                decks[1].click();
                if (!confirm.disabled || !mode.options[2].disabled) { throw Error("Invalid automatic action"); }
                mode.value = "include";
                mode.dispatchEvent(new Event("change"));
                type("new");
            }
            if (!decks[0].checked || decks[0].parentElement.textContent !== "<New>" || decks.length !== entities.length + 1 ||
                mode.disabled || confirm.disabled || !element.querySelector('[data-type="automaticTip"]').classList.contains("fn__none") ||
                submissions.length !== before || closed !== before) { throw Error("Incorrect state after creation"); }
            confirm.click();
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        return JSON.stringify({submissions, closed});
    }, {
        script: transpileModule(snippet + '\nreturn openFlashcardV2Membership(["a", "b"], () => {});', {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText,
        languages: readFileSync("appearance/langs/en.json", "utf8"),
    }, "", {show: false});
    assert.deepEqual(JSON.parse(result), {submissions: [
        ["new", ["a", "b"], "include"], ["new", ["a", "b"], "include"], ["old", ["a", "b"], "include"],
    ], closed: 2});
});


test("a late review-set save still refreshes data but cannot continue closed UI", () => {
    const start = source.indexOf("}, (mutationResponse) => {");
    const snippet = source.slice(start + "}, (mutationResponse) => {".length, source.indexOf("\n                });", start));
    for (const state of [{isConnected: true, closing: false}, {isConnected: true, closing: true}, {isConnected: false, closing: false}]) {
        let callbacks = 0;
        let mayContinue: boolean;
        let closed = 0;
        const scope = {
            saved: false,
            mutationResponse: {data: {revisions: [{}]}},
            readFlashcardV2Revision: (revision: unknown) => revision,
            isFlashcardReviewSet: () => true,
            callback: (_revision: unknown, canContinue: boolean) => { callbacks++; mayContinue = canContinue; },
            dialog: {element: {isConnected: state.isConnected, dataset: {dialogClosing: state.closing ? "true" : undefined}}, destroy: () => { closed++; }},
        };
        runInNewContext(snippet, scope);
        assert.equal(scope.saved, true);
        assert.equal(callbacks, 1);
        assert.equal(mayContinue, state.isConnected && !state.closing);
        assert.equal(closed, mayContinue ? 1 : 0);
    }
});

test("deck selection, renaming and duplicate names keep the original edit target", {skip: !canRunBrowser}, async () => {
    const program = source.slice(source.indexOf("const filterFlashcardDecks ="), source.indexOf("const renderReviewSet =")) +
        source.slice(source.indexOf("const flashcardDeckChoice ="), source.indexOf("const openFlashcardV2Membership =")) +
        source.slice(source.indexOf("const openFlashcardV2ReviewSetEditor ="), source.indexOf("const renderFlashcardV2Preset ="));
    const result = await runBrowserCase(async data => {
        const element = document.body;
        const deck = {entityID: "id", revisionID: "rev", payload: {name: "Math", newLimit: 7, reviewLimit: 34,
            defaultReviewMode: "reinforcement", order: {mode: "added"}}};
        let mutation: unknown;
        const handlers = {
            window: {siyuan: {languages: JSON.parse(data.lang), notebooks: [] as never[], config: {flashcard: {newCardLimit: 1, reviewCardLimit: 2}}}},
            fetchSyncPost: async () => ({code: 0, data: {entities: [deck, {entityID: "other", payload: {name: "Physics"}}]}}),
            fetchPost: (url: string, params: {mutations: unknown[]}, callback: (res: object) => void) => {
                if (url.endsWith("listEntities")) { callback({data: {entities: []}}); }
                else { mutation = params.mutations[0]; }
            },
            Dialog: class {
                element = element;
                constructor(options: {content: string}) { element.innerHTML = options.content; }
                destroy() { element.replaceChildren(); }
            },
            sortFlashcardDecks: (items: unknown[]) => items, isFlashcardReviewSet() {}, genUUID: () => "new",
            readFlashcardV2Revision: (value: unknown) => value, getFlashcardDeckDisplayName: (payload: {name: string}) => payload.name,
            isMobile: () => false, escapeHtml: String, escapeAttr: String, priorityLabel: String,
            reviewSetPredicateValues: () => ({}), reviewSetTagValues: () => ({}),
            flashcardTagFilterFields: () => "", bindFlashcardTagFilter() {}, validateFlashcardV2Fields: () => true,
            createFlashcardV2Operation: () => () => ({}), toFlashcardV2JSON: (value: unknown) => value,
            submitFlashcardV2Form: (_root: HTMLElement, save: () => void) => save(),
        };
        await new Function(...Object.keys(handlers), data.script)(...Object.values(handlers));
        const confirm = () => element.querySelector<HTMLButtonElement>(".b3-dialog__action button:last-child");
        const states = [confirm().disabled];
        const createButton = confirm().textContent;
        const name = element.querySelector<HTMLInputElement>('[data-type="name"]');
        for (const value of ["ma", " mAtH "]) {
            name.value = value;
            name.dispatchEvent(new Event("input"));
            states.push(confirm().disabled);
        }
        const message = () => element.querySelector<HTMLElement>("[data-name-hint]");
        const duplicate = message().textContent;
        element.querySelector<HTMLInputElement>("[data-deck-choice]").click();
        const list = element.querySelector<HTMLElement>("[data-existing-decks]");
        const input = element.querySelector<HTMLInputElement>('[data-type="name"]');
        const selected = message().textContent;
        const saveButton = confirm().textContent;
        const selectedHintHidden = message().classList.contains("fn__none");
        const aboveList = message().previousElementSibling === input && message().nextElementSibling === list;
        const changes = ["Ma", "MATH", " physics ", " Math ", "Math $& ${z} <b>"].map(value => {
            input.value = value;
            input.dispatchEvent(new Event("input"));
            return [message().textContent, confirm().disabled, list.classList.contains("fn__none"),
                !!list.querySelector("[data-deck-name=Math]:not(.fn__none) input:checked")];
        });
        confirm().click();
        return JSON.stringify({states, duplicate, selected, selectedHintHidden, createButton, saveButton, aboveList, changes, mutation});
    }, {lang: readFileSync("appearance/langs/en.json", "utf8"),
        script: transpileModule(program + "\nreturn openFlashcardV2ReviewSetEditor(undefined, () => {});", {
            compilerOptions: {target: ScriptTarget.ES2021},
        }).outputText}, "", {show: false});
    const lang = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    assert.deepEqual(JSON.parse(result), {
        states: [true, false, true], duplicate: lang.flashcardDeckExists, selected: "", selectedHintHidden: true,
        createButton: lang.createDeck, saveButton: lang.save, aboveList: true,
        changes: [
            ["The deck “Math” will be renamed to “Ma”", false, true, true],
            ["The deck “Math” will be renamed to “MATH”", false, true, true],
            [lang.flashcardDeckExists, true, false, false],
            ["", false, false, true],
            ["The deck “Math” will be renamed to “Math $& ${z} <b>”", false, true, false],
        ],
        mutation: {
            entityType: "reviewSet", entityID: "id", expectedRevisionID: "rev", requireAbsent: false,
            payload: {id: "id", name: "Math $& ${z} <b>", newLimit: 7, reviewLimit: 34,
                defaultReviewMode: "reinforcement", order: {mode: "added"}},
        },
    });
});
