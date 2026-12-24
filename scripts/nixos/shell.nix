# NixOS 开发环境：提供内核与桌面端开发所需的 Go、Node.js、pnpm 与 Electron。
# npm 下载的 Electron 二进制依赖 FHS 布局，在 NixOS 上无法直接运行，因此改用 nixpkgs 中同一主版本的 Electron，
# 并通过 ELECTRON_OVERRIDE_DIST_PATH 让 app/node_modules/electron 指向它。
# 用法：nix-shell scripts/nixos/shell.nix，或直接运行 scripts/nixos/siyuan-dev.sh。
{ pkgs ? import <nixpkgs> { } }:

let
  # 与 app/package.json 中的 electron 主版本保持一致，升级 Electron 主版本时同步修改。
  electron = pkgs.electron_45;
  # electron 包从 ELECTRON_OVERRIDE_DIST_PATH/electron 启动程序。libexec 下的原始二进制缺少 nixpkgs 启动脚本设置的
  # GSettings、GIO 与沙箱环境变量，启动时会因 Chromium 内部检查失败而以 SIGILL 退出，因此这里链接到 bin/electron 启动脚本。
  electronDist = pkgs.runCommand "siyuan-electron-dist" { } ''
    mkdir -p $out
    ln -s ${electron}/bin/electron $out/electron
  '';
in
pkgs.mkShell {
  name = "siyuan-dev";

  packages = [
    pkgs.go
    pkgs.gcc
    pkgs.pkg-config
    pkgs.nodejs_24
    pkgs.pnpm
    pkgs.git
    pkgs.python3
    pkgs.curl
    electron
  ];

  # 内核依赖 CGO（sqlcipher、fts5）；使用 nixpkgs 提供的 Go，不在构建时下载其他工具链。
  CGO_ENABLED = "1";
  GOTOOLCHAIN = "local";
  # 禁止 electron 包下载不可运行的二进制，统一使用上面的 nixpkgs Electron。
  ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
  ELECTRON_OVERRIDE_DIST_PATH = "${electronDist}";
  SIYUAN_NIX_SHELL = "1";

  # pnpm 会按 app/package.json 的 packageManager 自动切换版本，但下载的是 NixOS 无法运行的预编译二进制
  # （npm 上的 pnpm 包同样如此），因此关闭自动切换，直接使用 nixpkgs 构建的 pnpm。
  # 依赖安装使用 --frozen-lockfile，不会因 pnpm 小版本不同改写 pnpm-lock.yaml。
  pnpm_config_manage_package_manager_versions = "false";

  shellHook = ''
    echo "SiYuan dev shell: go $(go env GOVERSION), node $(node --version), pnpm $(pnpm --version), electron ${electron.version}"
  '';
}
