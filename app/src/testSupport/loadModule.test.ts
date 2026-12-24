import * as assert from "node:assert/strict";
import {test} from "node:test";
import {evaluateModule} from "./loadModule";
import {createSourceFile, ModuleKind, ScriptTarget, transpileModule} from "./typescript.mjs";

test("native CommonJS output supports isolated exports and dependency stubs", () => {
    const source = 'import {start} from "./dep"; let n: number = start; export const next = () => ++n;';
    const compiled = transpileModule(source, {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
    }).outputText;
    const load = (start: number) => evaluateModule<{next: () => number}>(compiled, {
        require: (id: string) => {
            assert.equal(id, "./dep");
            return {start};
        },
    });
    const first = load(1);
    const second = load(10);
    assert.equal(first.next(), 2);
    assert.equal(second.next(), 11);
    assert.equal(first.next(), 3);
});

test("local ASTs remain independent after releasing and reparsing the same file", () => {
    const first = createSourceFile("sample.ts", "export const a = 1;");
    const second = createSourceFile("sample.ts", "export const b = 2;");
    assert.equal(first.statements[0].getText(), "export const a = 1;");
    assert.equal(second.statements[0].getText(), "export const b = 2;");
});
