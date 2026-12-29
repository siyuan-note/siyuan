import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {createSourceFile, isCallExpression, isVariableStatement, ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {bindSearchInput} from "../../search/input";

const evaluate = (source: string, globals: Record<string, unknown>) => {
    runInNewContext(transpileModule(source, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, globals);
};

const inputHandlers = (method: number) => {
    const handlers: Record<string, (event: any) => void> = {};
    const source = createSourceFile("util.ts", readFileSync(__dirname + "/../../search/util.ts", "utf8"));
    const visit = (node: import("../../testSupport/typescript.mjs").Node) => {
        if (isCallExpression(node) && (node.expression.getText(source) === "bindSearchInput" ||
            node.expression.getText(source) === "searchInputElement.addEventListener" &&
            node.arguments[0].getText(source) === "\"keydown\"")) {
            evaluate(node.getText(source), {config: {method}, bindSearchInput, electronUndo: (): void => undefined,
                searchInputElement: {addEventListener: (type: string, handler: (event: any) => void) => handlers[type] = handler}});
        }
        node.forEachChild(visit);
    };
    visit(source);
    return handlers;
};

const runEnter = (targetId: string, method: number, resultType: string | undefined, bubble = false, keyword = "missing", targetType?: string) => {
    const calls: string[] = [];
    const hidden = {classList: {contains: () => true}};
    const current = resultType ? {getAttribute: () => resultType, dataset: {}} : null;
    const element = {querySelector: (selector: string) => {
        if (selector === "#searchAssets" || selector === "#searchUnRefPanel") return hidden;
        if (selector === "#searchInput") return {value: keyword};
        return {querySelector: () => current};
    }};
    const dialog = {element: {contains: () => true, querySelector: (selector: string) => selector === "#searchList" ? {} : element},
        data: {method}, editors: {edit: {protyle: {}}},
        destroy: (options?: {focus: string}) => calls.push(`close:${options?.focus}`)};
    const dependencies = {matchHotKey: () => false, hasClosestByClassName: () => false, getKeysByLiElement: (): string[] => [], Constants: {KEYCODELIST: {}},
        replace: () => calls.push("replace"), newFile: (_app: unknown, name: string, onCreated?: () => void) => {
            assert.equal(name, keyword);
            calls.push("newFile");
            onCreated?.();
        }, openSearchEditor: () => calls.push("open")};
    const exports: Record<string, unknown> = {};
    runInNewContext(transpileModule(readFileSync(__dirname + "/searchKeydown.ts", "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText, {exports, require: () => dependencies, getSelection: () => ({rangeCount: 1, getRangeAt: () => ({startContainer: {}})}),
        window: {siyuan: {dialogs: [dialog], config: {keymap: {general: {}, editor: {general: {}}}}, storage: {}, menus: {menu: {element: hidden}}}}});
    const handle = exports.searchKeydown as typeof import("./searchKeydown").searchKeydown;
    const event = {key: "Enter", target: {id: targetId, dataset: {type: targetType}}, defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; }, stopPropagation(): void {}};
    let handled = false;
    if (bubble) {
        inputHandlers(method).keydown(event);
        const source = createSourceFile("keydown.ts", readFileSync(__dirname + "/keydown.ts", "utf8"));
        const declaration = source.statements.find(statement => isVariableStatement(statement) &&
            statement.declarationList.declarations.some(item => item.name.getText(source) === "windowKeyDown"));
        assert.ok(declaration);
        evaluate(declaration.getText(source) + "\nwindowKeyDown({}, event);", {
            exports: {}, event, switchDialog: undefined, filterHotkey: () => false,
            searchKeydown: (app: Parameters<typeof handle>[0], event: KeyboardEvent) => handled = handle(app, event),
            isWindow: () => false, bindMenuKeydown: () => true,
        });
        assert.equal(event.defaultPrevented, true);
    } else {
        handled = handle({} as Parameters<typeof handle>[0], event as unknown as KeyboardEvent);
    }
    return {calls, handled};
};

test("replace Enter never creates a document for an empty result in any search method", () => {
    for (const method of [0, 1, 2, 3]) {
        for (const resultType of ["search-new", undefined, "search-result"]) {
            assert.deepEqual(runEnter("replaceInput", method, resultType), {calls: ["replace"], handled: true});
        }
    }
});

test("search input Enter retains keyword document creation and ordinary result opening", () => {
    assert.deepEqual(runEnter("searchInput", 0, "search-new"), {calls: ["newFile", "close:false"], handled: true});
    assert.deepEqual(runEnter("searchInput", 1, "search-new"), {calls: [], handled: false});
    assert.deepEqual(runEnter("searchInput", 0, "search-result"), {calls: ["open"], handled: true});
    assert.deepEqual(runEnter("searchInput", 2, "search-result"), {calls: [], handled: false});
});

test("Enter on a database mirror control leaves activation to the focused button", () => {
    for (const type of ["search-mirrors", "search-mirror"]) {
        assert.deepEqual(runEnter("", 0, "search-item", false, "Giffgaff", type), {calls: [], handled: false});
    }
});

test("search input Enter reaches global result opening while beforeinput prevents line breaks", () => {
    for (const method of [0, 1, 3]) {
        for (const keyword of ["", "missing"]) {
            assert.deepEqual(runEnter("searchInput", method, "search-result", true, keyword), {calls: ["open"], handled: true});
        }
    }
    assert.deepEqual(runEnter("searchInput", 0, "search-new", true), {calls: ["newFile", "close:false"], handled: true});
});

test("search input rejects non-SQL line breaks and preserves SQL multiline editing", () => {
    for (const method of [0, 1, 2, 3]) {
        for (const inputType of ["insertLineBreak", "insertParagraph", "insertText", "insertCompositionText"]) {
            const event = {inputType, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }};
            inputHandlers(method).beforeinput(event);
            assert.equal(event.defaultPrevented, ["insertLineBreak", "insertParagraph"].includes(inputType) && method !== 2);
        }
    }
});
