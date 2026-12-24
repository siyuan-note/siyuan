const {execFileSync} = require("node:child_process");
const fs = require("node:fs");
const {createRequire} = require("node:module");
const path = require("node:path");
const {Arch} = require("electron-builder");

const repository = "https://github.com/siyuan-note/siyuan";

function updateInfo(version, arch) {
    if (arch !== Arch.x64 && arch !== Arch.arm64) {
        throw new Error("Unsupported AppImage architecture");
    }
    const channel = version.split("+")[0].includes("-") ? "latest-pre" : "latest";
    const suffix = arch === Arch.arm64 ? "-arm64" : "";
    return `gh-releases-zsync|siyuan-note|siyuan|${channel}|siyuan-*-linux${suffix}.AppImage.zsync`;
}

// 只填充运行时为更新信息预留的 ELF 节，保持 SquashFS 偏移不变。readelf 可在 x64 主机读取 ARM64 文件。
function prepareRuntime(runtime, info) {
    const sections = execFileSync("readelf", ["-SW", runtime], {encoding: "utf8", env: {...process.env, LC_ALL: "C"}});
    const match = /\]\s+\.upd_info\s+PROGBITS\s+\S+\s+([\da-f]+)\s+([\da-f]+)\s/i.exec(sections);
    const data = fs.readFileSync(runtime);
    const offset = parseInt(match?.[1], 16);
    const size = parseInt(match?.[2], 16);
    if (!match || !offset || offset + size > data.length || Buffer.byteLength(info) >= size) {
        throw new Error(`Missing or invalid AppImage .upd_info section in ${runtime}`);
    }
    data.fill(0, offset, offset + size);
    data.write(info, offset);
    return data;
}

function configureAppImage(target, appInfo, arch) {
    const version = appInfo.version;
    const info = updateInfo(version, arch);
    // electron-builder 的不同 Linux 目标可能共享 desktop 对象，只给 AppImage 添加更新字段。
    const desktop = target.options.desktop;
    target.options.desktop = {...desktop, entry: {
        ...desktop.entry,
        "X-AppImage-Homepage": repository,
        "X-AppImage-Name": appInfo.productName,
        "X-AppImage-Version": version,
        "X-AppImage-Arch": arch === Arch.arm64 ? "aarch64" : "x86_64",
        "X-AppImage-UpdateURL": repository,
    }};
    return info;
}

async function prepareAppImage({packager, targets, arch}) {
    const target = targets.find(item => item.name === "appImage");
    if (!target) {
        return;
    }
    const info = configureAppImage(target, packager.appInfo, arch);
    // 在 electron-builder 生成分块校验数据之前使用独立的运行时副本，不修改下载缓存。
    const builderRequire = createRequire(require.resolve("electron-builder"));
    const library = path.dirname(builderRequire.resolve("app-builder-lib"));
    const {getAppImageTools} = require(path.join(library, "toolsets/linux.js"));
    const tools = await getAppImageTools(packager.config.toolsets.appimage, arch);
    const dir = await packager.info.tempDirManager.createTempDir({prefix: "appimage"});
    // mksquashfs 是启动脚本，按相对路径加载同目录的环境文件和宿主平台工具。
    const root = path.dirname(tools.mksquashfs);
    for (const name of fs.readdirSync(root)) {
        if (name !== "runtimes") {
            fs.symlinkSync(path.join(root, name), path.join(dir, name));
        }
    }
    fs.mkdirSync(path.join(dir, "runtimes"));
    fs.writeFileSync(path.join(dir, "runtimes", path.basename(tools.runtime)), prepareRuntime(tools.runtime, info));
    useAppImageToolsPath(packager.info, dir);
}

function useAppImageToolsPath(packagerInfo, dir) {
    const previous = process.env.APPIMAGE_TOOLS_PATH;
    process.env.APPIMAGE_TOOLS_PATH = dir;
    // Electron Builder calls .catch() on the returned Promise.
    packagerInfo.disposeOnBuildFinish(async () => {
        if (previous === undefined) {
            delete process.env.APPIMAGE_TOOLS_PATH;
        } else {
            process.env.APPIMAGE_TOOLS_PATH = previous;
        }
    });
}

function artifactBuildCompleted({file, packager, arch}) {
    if (!file?.endsWith(".AppImage")) {
        return;
    }
    const embedded = execFileSync("readelf", ["-p", ".upd_info", file], {encoding: "utf8"});
    if (!embedded.trimEnd().endsWith(updateInfo(packager.appInfo.version, arch))) {
        throw new Error(`Incorrect AppImage update information in ${file}`);
    }
    const name = path.basename(file);
    const url = `${repository}/releases/download/v${packager.appInfo.version}/${name}`;
    execFileSync("zsyncmake", ["-u", url, "-o", name + ".zsync", name], {cwd: path.dirname(file), stdio: "inherit"});
}

exports.prepareAppImage = prepareAppImage;
exports.configureAppImage = configureAppImage;
exports.artifactBuildCompleted = artifactBuildCompleted;
exports.useAppImageToolsPath = useAppImageToolsPath;
