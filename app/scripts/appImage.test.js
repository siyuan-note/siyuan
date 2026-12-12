const assert = require("node:assert/strict");
const fs = require("node:fs");
const {createRequire} = require("node:module");
const path = require("node:path");
const {test} = require("node:test");
const {configureAppImage, artifactBuildCompleted} = require("./appImage");

const project = path.resolve(__dirname, "..");
const builderRequire = createRequire(require.resolve("electron-builder"));
const {Arch, LinuxPackager} = builderRequire("app-builder-lib");
const library = path.dirname(builderRequire.resolve("app-builder-lib"));
const {getConfig, validateConfiguration} = require(path.join(library, "util/config/config.js"));
const {LinuxTargetHelper} = require(path.join(library, "targets/LinuxTargetHelper.js"));
const AppImageTarget = require(path.join(library, "targets/appimage/AppImageTarget.js")).default;
const {resolveFunction} = require(path.join(library, "util/resolve.js"));

for (const [arch, suffix, machine] of [[Arch.x64, "", "x86_64"], [Arch.arm64, "-arm64", "aarch64"]]) {
    test(`AppImage desktop entry and update channels for ${machine}`, async () => {
        const config = await getConfig(project, path.join(project, `electron-builder-linux${suffix}.yml`), null);
        await validateConfiguration(config);
        const hook = await resolveFunction(null, path.resolve(project, config.artifactBuildCompleted), "artifactBuildCompleted", project);
        assert.equal(hook, artifactBuildCompleted);
        hook({file: "siyuan-linux.deb"});
        for (const [version, channel] of [["3.9.1", "latest"], ["3.9.1-alpha.6", "latest-pre"],
            ["3.9.1-beta.2", "latest-pre"], ["3.9.1-rc.1", "latest-pre"]]) {
            const metadata = {...JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8")), version};
            const packager = new LinuxPackager({config, projectDir: project, metadata, framework: {name: "electron"}});
            const target = new AppImageTarget("AppImage", packager, new LinuxTargetHelper(packager), project);
            const info = configureAppImage(target, packager.appInfo, arch);
            assert.equal(info, `gh-releases-zsync|siyuan-note|siyuan|${channel}|siyuan-*-linux${suffix}.AppImage.zsync`);
            const lines = (await target.desktopEntry.value).split("\n");
            for (const field of ["Name=SiYuan", "Homepage=https://github.com/siyuan-note/siyuan",
                "UpdateURL=https://github.com/siyuan-note/siyuan", "Arch=" + machine, "Version=" + version]) {
                assert.ok(lines.includes("X-AppImage-" + field), field);
            }
            assert.ok(lines.includes("Exec=AppRun --no-sandbox %U"));
            assert.ok(!Object.keys(config.linux.desktop.entry).some(key => key.startsWith("X-AppImage-")));
        }
    });
}
