const assert = require("node:assert/strict");
const {mkdtempSync, readFileSync, rmSync} = require("node:fs");
const {tmpdir} = require("node:os");
const path = require("node:path");
const {test} = require("node:test");
const {runInNewContext} = require("node:vm");
const webpack = require("webpack");

for (const [name, configure] of [
    ["desktop", require("../webpack.desktop")],
    ["mobile", require("../webpack.mobile")],
]) {
    test(`${name} production minification preserves BigInt exponentiation in filesize`, async (t) => {
        const output = mkdtempSync(path.join(tmpdir(), "siyuan-filesize-"));
        t.after(() => rmSync(output, {recursive: true, force: true}));
        const {optimization} = configure({}, {mode: "production"});
        const stats = await new Promise((resolve, reject) => {
            webpack({
                mode: "production",
                context: path.resolve(__dirname, ".."),
                entry: "filesize",
                optimization,
                output: {path: output, filename: "bundle.js", library: {type: "window", name: "size"}},
            }, (error, result) => error ? reject(error) : resolve(result));
        });
        assert.ok(!stats.hasErrors(), stats.toString("errors-only"));
        const window = {};
        runInNewContext(readFileSync(path.join(output, "bundle.js"), "utf8"), {window});
        assert.equal(window.size.filesize(1024n, {standard: "iec"}), "1 KiB");
    });
}
