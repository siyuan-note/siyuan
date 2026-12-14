const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {test} = require("node:test");
const vm = require("node:vm");
const webpack = require("webpack");

for (const [name, createConfig] of [
    ["desktop", require("../webpack.desktop")],
    ["mobile", require("../webpack.mobile")],
]) {
    test(`${name} Web production bundle can load filesize`, async t => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "siyuan-web-startup-"));
        t.after(() => fs.rmSync(directory, {recursive: true, force: true}));

        // 使用实际的 Web 压缩配置，覆盖依赖在模块加载时执行的代码。
        fs.writeFileSync(path.join(directory, "entry.mjs"), [
            'import {filesize} from "filesize";',
            'globalThis.formattedSize = filesize(1024, {standard: "iec"});',
        ].join("\n"));
        const {optimization} = createConfig({}, {mode: "production"});
        const stats = await new Promise((resolve, reject) => {
            webpack({
                mode: "production",
                context: directory,
                entry: "./entry.mjs",
                output: {path: directory, filename: "bundle.js"},
                resolve: {modules: [path.resolve(__dirname, "../node_modules"), "node_modules"]},
                optimization,
            }, (error, result) => error ? reject(error) : resolve(result));
        });
        assert.equal(stats.hasErrors(), false, stats.toString({all: false, errors: true}));
        const browser = {};
        vm.runInNewContext(fs.readFileSync(path.join(directory, "bundle.js"), "utf8"), browser);
        assert.equal(browser.formattedSize, "1 KiB");
    });
}
