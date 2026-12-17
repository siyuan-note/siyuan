#!/usr/bin/env bash
# NixOS 下构建、运行与测试思源桌面端。不在 nix-shell 中时会自动通过 scripts/nixos/shell.nix 重新进入。
# 开发内核使用仓库内 .cache/nixos-dev/ 下独立的主目录与工作空间，不会读写日常使用的思源数据。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
APP_DIR="$REPO_ROOT/app"
KERNEL_DIR="$REPO_ROOT/kernel"
DEV_DIR="$(realpath -m "${SIYUAN_DEV_DIR:-$REPO_ROOT/.cache/nixos-dev}")"
KERNEL_BIN="$APP_DIR/kernel/SiYuan-Kernel"
KERNEL_PORT=6806

usage() {
    cat <<'EOF'
Usage: scripts/nixos/siyuan-dev.sh [command] [args...]

Without a command, runs "run": builds everything and opens the desktop app.

Commands:
  deps              Install frontend dependencies (pnpm install --frozen-lockfile)
  kernel            Build the kernel into app/kernel/SiYuan-Kernel
  frontend          Build the frontend once in development mode
  watch             Rebuild the frontend on every change (pnpm run dev, keeps running)
  build             deps + kernel + frontend
  kernel-run        Run the dev kernel with an isolated test workspace
  start             Start the desktop app (needs a running dev kernel)
  run               build, then start the dev kernel in the background and the desktop app
  lint              pnpm run lint
  test [files...]   pnpm run test:focused <files>, or pnpm test without files
  shell             Open the NixOS development shell

Environment:
  SIYUAN_DEV_DIR    Home directory and workspace for the dev kernel (default: .cache/nixos-dev)
EOF
}

# 不在开发环境中时，带着原参数重新进入 nix-shell。
if [[ "${SIYUAN_NIX_SHELL:-}" != "1" ]]; then
    if [[ "${1:-}" == "shell" ]]; then
        exec nix-shell "$SCRIPT_DIR/shell.nix"
    fi
    exec nix-shell "$SCRIPT_DIR/shell.nix" --run "$(printf '%q ' "$0" "$@")"
fi

port_in_use() {
    (exec 3<>"/dev/tcp/127.0.0.1/$KERNEL_PORT") 2>/dev/null
}

cmd_deps() {
    (cd "$APP_DIR" && pnpm install --frozen-lockfile)
}

cmd_kernel() {
    (cd "$KERNEL_DIR" && go build -tags "fts5 sqlcipher" -o "$KERNEL_BIN")
    echo "Kernel built: $KERNEL_BIN"
}

# pnpm run dev 的开发构建默认持续监听文件变化、不会退出，一次性构建时用 --no-watch 关闭监听。
cmd_frontend() {
    (cd "$APP_DIR" && pnpm exec webpack --mode development --config webpack.config.js \
        --config webpack.markdown.js --no-watch)
}

cmd_watch() {
    cd "$APP_DIR" && exec pnpm run dev
}

cmd_build() {
    cmd_deps
    cmd_kernel
    cmd_frontend
}

# 桌面端开发模式固定连接 6806 端口，端口被占用时多半是日常使用的思源，直接报错以免连到真实数据。
check_port_free() {
    if port_in_use; then
        echo "Port $KERNEL_PORT is already in use. Quit the running SiYuan (or other kernel) first." >&2
        exit 1
    fi
}

cmd_kernel_run() {
    check_port_free
    [[ -x "$KERNEL_BIN" ]] || cmd_kernel
    mkdir -p "$DEV_DIR/home" "$DEV_DIR/workspace"
    cd "$APP_DIR/kernel"
    exec ./SiYuan-Kernel serve --mode=dev --port="$KERNEL_PORT" --home-dir="$DEV_DIR/home" \
        --workspace="$DEV_DIR/workspace" --wd="$APP_DIR"
}

# 端口可连接并不代表它属于测试内核。核对测试目录的端口记录与进程参数，忽略异常退出留下的旧记录。
dev_kernel_ready() {
    port_in_use || return 1
    python3 - "$DEV_DIR" "$KERNEL_PORT" <<'PY'
import json
import sys
from pathlib import Path

root, port = sys.argv[1:]
try:
    ports = json.loads((Path(root) / "home/.config/siyuan/port.json").read_text())
except (OSError, ValueError):
    sys.exit(1)
if not isinstance(ports, dict):
    sys.exit(1)
expected = ("--mode=dev", f"--home-dir={root}/home", f"--workspace={root}/workspace", f"--port={port}")
for pid, value in ports.items():
    if not pid.isdecimal() or port != value:
        continue
    try:
        args = (Path("/proc") / pid / "cmdline").read_bytes().split(b"\0")
    except OSError:
        continue
    if all(arg.encode() in args for arg in expected):
        sys.exit(0)
sys.exit(1)
PY
}

cmd_start() {
    if [[ ! -x "$ELECTRON_OVERRIDE_DIST_PATH/electron" ]]; then
        echo "Electron binary not found at $ELECTRON_OVERRIDE_DIST_PATH/electron" >&2
        exit 1
    fi
    if ! dev_kernel_ready; then
        echo "No matching dev kernel on port $KERNEL_PORT; run 'scripts/nixos/siyuan-dev.sh kernel-run' in another terminal first." >&2
        exit 1
    fi
    # Electron 也使用测试内核的工作空间记录和独立的单实例锁。保留原配置目录以读取 KDE 布局。
    cd "$APP_DIR"
    local desktop_config="${XDG_CONFIG_HOME:-$HOME/.config}"
    HOME="$DEV_DIR/home" XDG_CONFIG_HOME="$DEV_DIR/home/.config" \
        XDG_CONFIG_DIRS="$desktop_config:${XDG_CONFIG_DIRS:-/etc/xdg}" \
        SIYUAN_WORKSPACE_PATH="$DEV_DIR/workspace" pnpm run start
}

cmd_run() {
    check_port_free
    cmd_build
    mkdir -p "$DEV_DIR"
    "$0" kernel-run > "$DEV_DIR/kernel.log" 2>&1 &
    local kernel_pid=$!
    # 退出时停止本脚本启动的开发内核；立即展开 PID，避免函数返回后局部变量失效。
    trap "kill $kernel_pid 2>/dev/null || true" EXIT
    echo "Dev kernel started (pid $kernel_pid), log: $DEV_DIR/kernel.log"
    for _ in $(seq 1 60); do
        dev_kernel_ready && break
        if ! kill -0 "$kernel_pid" 2>/dev/null; then
            echo "Dev kernel exited, see $DEV_DIR/kernel.log" >&2
            exit 1
        fi
        sleep 1
    done
    cmd_start
}

cmd_test() {
    cd "$APP_DIR"
    if [[ $# -gt 0 ]]; then
        pnpm run test:focused "$@"
    else
        pnpm test
    fi
}

command="${1:-}"
[[ $# -gt 0 ]] && shift
case "$command" in
    deps) cmd_deps ;;
    kernel) cmd_kernel ;;
    frontend) cmd_frontend ;;
    watch) cmd_watch ;;
    build) cmd_build ;;
    kernel-run) cmd_kernel_run ;;
    start) cmd_start ;;
    run|"") cmd_run ;;
    lint) cd "$APP_DIR" && pnpm run lint ;;
    test) cmd_test "$@" ;;
    shell) exec bash ;;
    -h|--help|help) usage ;;
    *) echo "Unknown command: $command" >&2; usage >&2; exit 1 ;;
esac
