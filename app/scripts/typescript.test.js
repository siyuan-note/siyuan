const assert = require("node:assert/strict");
const {test} = require("node:test");

test("the native compiler is reused, releases each source immediately and closes on exit", t => {
    const calls = [];
    class API {
        constructor() {
            calls.push("start");
        }
        createSourceFile(file) {
            return {sourceFile: {file}, [Symbol.dispose]: () => calls.push(file)};
        }
        transpileModule() {
            calls.push("transpile");
        }
        close() {
            calls.push("close");
        }
    }
    t.mock.module("@typescript/native/sync", {exports: {API, ModuleKind: {}}});
    const {createSourceFile, transpileModule} = require("../src/testSupport/typescript.mts");
    const existing = new Set(process.rawListeners("exit"));
    assert.deepEqual(calls, []);
    assert.equal(createSourceFile("a.ts", "").file, "a.ts");
    assert.deepEqual(calls, ["start", "a.ts"]);
    transpileModule("");
    createSourceFile("b.ts", "");
    const added = process.rawListeners("exit").filter(listener => !existing.has(listener));
    assert.equal(added.length, 1);
    added[0]();
    assert.deepEqual(calls, ["start", "a.ts", "transpile", "b.ts", "close"]);
});
