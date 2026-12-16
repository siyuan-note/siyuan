const assert = require("node:assert/strict");
const fs = require("node:fs").promises;
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {Arch} = require("electron-builder");
const afterPack = require("./afterPack");

test("both Windows packages include x64 Pandoc and its resources", async () => {
  for (const name of ["electron-builder.yml", "electron-builder-arm64.yml"]) {
    const config = await fs.readFile(path.join(__dirname, "..", name), "utf8");
    assert.match(config, /from: "pandoc\/pandoc-windows-amd64\.zip"\s+to: "pandoc\.zip"/);
    assert.match(config, /from: "pandoc\/pandoc-resources"\s+to: "pandoc-resources"/);
  }
});

const PANDOC_ZIP = "UEsDBBQAAAAIAFxK/lz1kGVQDQAAAAsAAAAOAAAAYmluL3BhbmRvYy5leGUrSS0u0S1IzEvJTwYAUEsDBBQAAAAIAFxK/lzzFYE4CwAAAAkAAAANAAAAQ09QWVJJR0hULnR4dEvOL6gsykzPKAEAUEsBAhQAFAAAAAgAXEr+XPWQZVANAAAACwAAAA4AAAAAAAAAAAAAAIABAAAAAGJpbi9wYW5kb2MuZXhlUEsBAhQAFAAAAAgAXEr+XPMVgTgLAAAACQAAAA0AAAAAAAAAAAAAAIABOQAAAENPUFlSSUdIVC50eHRQSwUGAAAAAAIAAgB3AAAAbwAAAAAA";

test("afterPack extracts Pandoc on Windows ARM64 and removes the archive", async () => {
  const appOutDir = await fs.mkdtemp(path.join(os.tmpdir(), "siyuan-after-pack-"));
  try {
    const resourcesDir = path.join(appOutDir, "resources");
    await fs.mkdir(resourcesDir, {recursive: true});
    await fs.writeFile(path.join(resourcesDir, "pandoc.zip"), Buffer.from(PANDOC_ZIP, "base64"));

    await afterPack({appOutDir, electronPlatformName: "win32", arch: Arch.arm64});

    assert.equal(await fs.readFile(path.join(resourcesDir, "pandoc", "bin", "pandoc.exe"), "utf8"), "test-pandoc");
    assert.equal(await fs.readFile(path.join(resourcesDir, "pandoc", "COPYRIGHT.txt"), "utf8"), "copyright");
    await assert.rejects(fs.access(path.join(resourcesDir, "pandoc.zip")));
  } finally {
    await fs.rm(appOutDir, {force: true, recursive: true});
  }
});

test("afterPack rejects a missing Pandoc archive on both Windows architectures", async () => {
  const appOutDir = await fs.mkdtemp(path.join(os.tmpdir(), "siyuan-after-pack-"));
  try {
    await fs.mkdir(path.join(appOutDir, "resources"), {recursive: true});
    for (const arch of [Arch.x64, Arch.arm64]) {
      await assert.rejects(
        afterPack({appOutDir, electronPlatformName: "win32", arch}),
        /Packaged Pandoc archive not found/
      );
    }
  } finally {
    await fs.rm(appOutDir, {force: true, recursive: true});
  }
});
