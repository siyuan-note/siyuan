# 发布流程、构建与安装包校验

<!-- release-version: 3.9.1 -->

> **使用范围：`scripts/build-release.py` 是思源官方打包脚本，仅供官方发布环境使用，其他环境请勿使用。脚本依赖官方构建机器的目录结构、工具链、WSL 配置和签名环境，不是通用打包工具。**

需要 Python 3.11 或更新版本。安装包检查不需要更改打包流程，也不需要从其他机器带回基准文件。EXE、DMG、AppImage、DEB、RPM 等格式还需要 7-Zip，可用 `--sevenzip` 指定路径。

## 发布分工

- 正式版按下文完成本地构建、产物汇总、检查和手动发布
- alpha、beta、rc 由 GitHub Actions 自动发布：准备并同步主仓库和 Android 仓库的版本后，推送对应预发布标签，不同时手动上传同名发布产物

## 开发版发布步骤

alpha、beta、rc 使用语义化预发布版本号，例如 `3.9.1-alpha.1`、`3.9.1-beta.1`、`3.9.1-rc.1`。以下以 `3.9.1-beta.1` 为例，执行时替换为本次版本。自动发布由 [CD 工作流](../.github/workflows/cd.yml) 执行，无需运行本地四平台构建脚本。

### 1. 准备版本并同步代码

- 将 `kernel/util/working.go` 的 `Mode` 设置为 `prod`，将 `Ver` 和 `app/package.json` 的版本更新为同一个预发布版本号
- 更新 Android 仓库 `build.gradle` 的 `siyuanVersionName` 和 `siyuanVersionCode`，其中版本名称须与主仓库一致
- 先将 Android 发布准备提交同步到远端 `main`；工作流从该分支检查版本，并锁定本次构建使用的 Android 提交，不按主仓库标签检出 Android 仓库
- 提交并推送主仓库待发布代码，确认当前检出的是本次发布提交
- 确认仓库 Actions 所需的 Android 签名配置和凭据可用，凭据仅通过仓库 Secrets 管理，不写入文档或源代码

### 2. 打标签并触发构建

在主仓库根目录执行，仅推送本次标签：

```powershell
git tag v3.9.1-beta.1
git push origin v3.9.1-beta.1
```

推送包含 `-alpha`、`-beta` 或 `-rc` 的标签会触发 `CD For SiYuan`，以及 [Release Docker Image](../.github/workflows/dockerimage.yml) 的预发行镜像构建。标签去掉开头的 `v` 后必须与 `app/package.json` 版本完全一致，Android 版本也必须匹配，否则准备阶段会失败。预发行镜像只发布 `v` 加版本号的标签，不更新 `latest`。

### 3. 等待自动构建与发布

在 GitHub Actions 中查看本次标签对应的 `CD For SiYuan` 运行记录。工作流生成发布说明、运行检查并生成八个安装包和一个 AppImage 更新文件：

| 平台 | 自动发布产物 |
| --- | --- |
| Windows | AMD64 NSIS 安装包 |
| Linux | AMD64 AppImage、tar.gz、deb、rpm 和对应的 `.AppImage.zsync` |
| macOS | Intel、Apple Silicon 两个 DMG |
| Android | 官方版 ARM64 APK |

开发版当前不自动发布 Windows ARM64、Linux ARM64、Appx、鸿蒙、iOS 或其他 Android 渠道包，不使用正式版的全平台齐全清单。

工作流会自动生成并校验 `SHA256SUMS.txt`，创建预发布草稿，上传安装包、更新文件与摘要文件，再核对远端资产摘要，全部匹配后自动公开为预发布版本。这里的摘要由 GitHub Actions 生成；正式版本地构建脚本仍不生成摘要，由发布者最后手动执行自己的工具。

### 4. 检查结果与处理失败

- 确认本次工作流完成，检查测试日志；部分测试允许失败后继续，发布成功不代表所有测试都通过
- 确认对应标签的 GitHub Release 已公开且标记为预发布，版本正确，八个安装包、`.AppImage.zsync` 及 `SHA256SUMS.txt` 均已上传
- 若构建或上传失败，先检查失败步骤和已有 Release 状态；修复环境问题后可重跑失败任务，涉及源代码或版本调整时使用新的预发布版本和标签
- Android 依赖下载遇到 HTTP 429 时，基础等待为 120、240、480 秒，每次额外随机等待 0–30 秒；临时 5xx 和 GitHub 发布接口的临时 5xx 仍最多短退避两次。编译、签名、权限及校验错误不会因此重试。
- Android CD 仅缓存 Gradle 分发包及依赖。不同预发行标签不能共享彼此的 Actions 缓存；需要跨标签减少冷下载时，请在默认分支运行 `CD For SiYuan` 的 `android-gradle-cache` 模式预热。它只配置 Android Gradle 项目并检查离线缓存，不构建、不签名、不发布。选 `dev` 可验证该步骤，但其缓存不会供其他标签使用。
- 重试发布前重新读取草稿和远端资产，跳过摘要匹配的文件，只补缺失文件或 GitHub 留下的空上传占位；不会覆盖已上传但摘要不符的文件，也不会修改已公开的版本。不要同时手动上传或提前公开草稿

### 预发布产物验证

`CD For SiYuan` 发布前要求 Windows AMD64 的 `win.exe`、macOS ARM64 的 DMG 和 Linux AMD64 的 deb 实际安装并启动到主界面。九个发布资产（含 Android APK 和 AppImage 更新文件）均需通过静态校验。三个桌面启动报告的 SHA-256 必须与待发布文件一致，发布任务还会按校验报告中的摘要复核全部待上传的安装包和更新文件。

在 `CD For SiYuan` 的手动启动表单中选择 `windows`、`macos`、`linux` 或 `static`，填写构建的 Actions 运行 ID 和安装包版本号。桌面任务分别静默安装 Windows AMD64 安装包、挂载并部署 Apple Silicon DMG、通过包管理器安装 Linux AMD64 deb。应用启动后，验收等待可见主界面的前端就绪信号，并上传日志及安装包的 SHA-256。选择 `static` 可对同一次构建的九个发布资产运行静态校验。

选择 `windows-candidate` 可从所选分支单独构建 Windows AMD64 安装包，再运行同一项安装启动验收。选择 `release-check` 并填写现有构建的 Actions 运行 ID 和版本号，可运行同样的三项安装启动和八项静态校验。该模式只生成验收报告和校验和。

下载三项启动验收报告后，可以对安装包运行 `verify-release.py check --startup-results <报告下载目录>`。报告按 Actions 产物名称保存在 `startup-windows`、`startup-macos` 和 `startup-linux` 子目录中。

## 正式版发布步骤

除明确注明的步骤外，以下命令均在官方 Windows 构建机器的仓库根目录 `D:\88250\siyuan` 执行。

代理协助正式发布时，先核对发布者的全局 `AGENTS.md` 和本次请求。若发布者已明确要求发布正式版，且长期授权涵盖发布提交、推送、通过 PR 将 `dev` 合入 `master` 和发布后将 `master` 合回 `dev`，则按以下步骤执行并核验，无需逐次确认。仅要求修改文档、构建或校验安装包时，不适用这项发布授权。不得直接向主仓库的 `master` 提交或推送，不得强推。

### 1. 完成发布准备

生成本次正式版 changelogs，主仓库在 `dev` 上完成发布准备，其他仓库确认已切到各自的待发布分支。`master` 用于正式发布，通过发布 PR 接收 `dev` 的代码。

在主仓库根目录指定本次正式版版本，先查看准备计划：

```powershell
python -X utf8 scripts/prepare-release.py 3.9.1
```

脚本更新本文版本示例（包括下载地址）、内核、前端、Appx、Android、鸿蒙和 `b3log-index` 官网版本。本地须已有 `b3log-index` 仓库，默认放在主仓库同级目录。检查计划中的版本和路径后，选择以下一种方式执行。

仅修改文件，留待人工检查和提交：

```powershell
python -X utf8 scripts/prepare-release.py 3.9.1 --execute
```

确认主仓库、Android、鸿蒙已跟踪的改动均需发布，且 `b3log-index` 分支正确、无冲突或无关改动后，查看提交推送计划，再执行：

```powershell
python -X utf8 scripts/prepare-release.py 3.9.1 --publish
python -X utf8 scripts/prepare-release.py 3.9.1 --publish --execute
```

`--publish --execute` 会先完成版本准备，再提交并推送主仓库、Android、鸿蒙的全部已跟踪改动，创建并推送 Android 标签，并构建、校验、提交和推送官网。执行前处理未跟踪文件并确认各仓库分支；官网服务器在安装包发布并验证后部署。参数及失败处理见[发布准备脚本说明](#发布准备脚本说明)。

如果各仓库已手动提交并推送，可仅在 Android 当前提交版本匹配且工作区干净时创建本地标签，然后自行推送：

```powershell
python -X utf8 scripts/prepare-release.py 3.9.1 --tag-android --execute
```

准备脚本默认使用主仓库同级的 `siyuan-android`、`siyuan-harmony`、`b3log-index`，可用 `--android-dir`、`--harmony-dir`、`--index-dir` 指定路径。主仓库正式版标签在 GitHub 发布 Release 时创建，iOS 仓库仍需手动准备和同步。

全部发布改动提交并推送后，用 `git rev-parse HEAD` 记录主仓库本次构建提交的完整 SHA，并记录其他平台仓库的对应提交。从开始构建到发布 PR 合并期间保持 `dev` 停留在该提交，各构建机器使用同一主仓库提交。期间若增加了需要纳入本次发布的改动，先提交并推送，再从前端构建开始重新打包，重新记录构建提交并校验产物；不能仅凭版本号相同复用旧包。

### 2. 确认 WSL 自动同步条件

构建包含 Linux 或鸿蒙时，`build-release.py --execute` 会在预检阶段自动同步 WSL 仓库，无需手动拉取。默认使用用户 `d` 和 `/home/d/88250/siyuan`，目录须已有仓库及可用的 `origin` 远端。

WSL 同步安排在环境检查和签名证书检查之前。如果 SSH 需要私钥口令，脚本可从 `SIYUAN_WSL_SSH_PASSPHRASE` 读取；未设置时按终端提示输入。同步完成后才继续检查和构建，后续构建不会再次拉取仓库。已通过 SSH 代理解锁或两端提交一致时不会提示输入。脚本不保存口令。Windows 优先读取环境变量 `CODE_SIGN_KEY`，未提供 PIN 时才提示隐藏输入，预检通过后自动签名；设备要求触摸或使用 `--signing-ui` 时仍需人工交互。

两端提交不同时，脚本要求 Windows 和 WSL 工作区均无未提交或未跟踪文件，从 WSL 的 `origin` 获取 Windows 当前分支，确认 Windows 当前提交已在该远端分支中，且包含 WSL 当前提交，再以分离 HEAD 方式检出 Windows 的确切提交。不会跟随远端后续新增的提交，也不会强制重置、清理或暂存本地改动；遇到未推送提交、分叉或 WSL 超前时停止，由发布者处理。两端已是同一提交时跳过同步，继续检查构建输入一致性。只查看计划时不执行同步。

Windows 构建机可在当前进程或 Windows 用户环境中配置以下两个变量。脚本优先使用进程变量，已打开的终端未继承变量时会读取 Windows 用户环境。不要在命令行、脚本或聊天中填写实际值。用户环境变量会持久保存，同一用户的其他进程也可能读取，仅在受信任的构建机上配置。

| 环境变量 | 用途 | 未配置时 |
| --- | --- | --- |
| `CODE_SIGN_KEY` | Windows 代码签名的 YubiKey PIN | 兼容旧进程变量 `SIYUAN_SIGNING_PIN`，否则隐藏输入 |
| `SIYUAN_WSL_SSH_PASSPHRASE` | WSL 执行 `git fetch` 时解锁 SSH 私钥 | 使用现有 SSH 代理或终端提示 |

配置 SSH 口令时，脚本仅向同步用的 WSL 拉取进程传递该变量。临时助手只响应 OpenSSH 私钥解锁提示，主机密钥须已核实并受信任。认证失败时先检查主机密钥、SSH 身份和变量配置，不要将口令作为 Git 参数传入。

### 3. 准备构建环境

- 在 WSL 中安装 `binutils` 和 `zsync`，Linux 打包需要 `readelf` 和 `zsyncmake`
- 准备 Go、Node、pnpm、Windows 双架构编译器、gomobile、Android SDK/NDK、DevEco Studio 和 7-Zip；Appx 还需 `electron-windows-store`
- OCR 运行库归档缓存位于项目的 `.cache/ocr/`；手动下载时保留原文件名，不解压，脚本校验摘要后复用
- 停止正在运行的前端开发构建
- 插好 YubiKey，确认构建进程可读取 `CODE_SIGN_KEY`，也可在启动时隐藏输入 PIN
- 确认 Android、鸿蒙签名配置可用
- 桌面 `siyuan` 文件夹不要留有旧版本或同名安装包；分批构建时保留本次版本已验证的其他平台产物

### 4. 查看计划

```powershell
python -X utf8 scripts/build-release.py --appx
```

此命令只显示计划，不构建、不修改文件，也不检查构建工具或签名环境。

### 5. 执行构建

一次性构建 Windows、WSL Linux、Android 和鸿蒙。正式版需要两个 Appx 包，保留 `--appx`：

```powershell
python -X utf8 scripts/build-release.py --appx --execute
```

同时选择 Windows 和 Linux 时，WSL 在 Windows 构建期间提前检查工具链并安装 Linux 前端依赖。依赖安装完成后，Linux 等待 Windows 打包成功，再构建 Linux 前端和内核。Windows 完成后，同时选择的 Android 应用打包与 Linux 构建并行执行。选择 Windows 时，先准备 Windows 资源，再同时编译 AMD64、ARM64 和同时选中的 Android 内核，默认最多三个任务并行。AMD64 内核完成并验证后立即开始打包，无需等待 Android；ARM64 内核就绪且 AMD64 打包完成后，再打包 ARM64。Windows 安装包及签名始终串行，Android 编译可在其间继续运行，Android 阶段复用本次已编译的 AAR。可传入 `--kernel-jobs 2` 限制为两个任务，或用 `--kernel-jobs 1` 恢复这部分内核串行编译。

Linux 在首次调用 Go 前配置下载镜像，并在前端构建前检查所需工具链；工具链下载仍保留校验，网络或校验失败时提前退出。Linux 前端仅构建一次，AMD64、ARM64 内核并行编译，各自使用独立输出目录；Electron 安装包仍串行生成。同时选择 Linux 和鸿蒙时，Linux 安装包生成期间并行编译鸿蒙 ARM64 内核；内核成功后发送本次构建的就绪标记，鸿蒙阶段立即验证版本、架构和头文件并开始应用打包，无需等待 Linux 安装包或 Android 完成。仅选择鸿蒙时仍在鸿蒙阶段编译内核。任一并行任务失败时取消其余任务，中断时回收 Windows 子进程树及 WSL 构建进程组。

并行阶段分别记录状态和产物，`progress.json` 的 `current_stages` 列出所有运行阶段，`current_stage` 为逗号分隔的兼容摘要。记录写入加锁并原子更新；各平台产物仍须通过原有的新鲜度、版本和复制摘要检查。

Linux 双架构打包命令固定设置 `ELECTRON_BUILDER_COMPRESSION_LEVEL=5`，降低 `tar.gz` 的压缩耗时；该变量仅作用于 Linux Electron Builder 子进程。归档仍使用原有格式，产物仍须完成最终安装包校验。

并行编译日志分别保存在本次临时构建目录的 `kernel-logs/` 中，主日志记录任务启动、结束和失败。编译、打包失败或按 Ctrl+C 时，停止队列并回收仍在运行的编译进程；未开始的任务不再执行。Windows 资源准备阶段仅记录资源生成，各架构安装包阶段可与剩余内核编译重叠。

包含 Windows 时，先读取签名 PIN；预检验证通过后自动完成后续签名。仅查看计划或构建其他平台时不询问 PIN。WSL 的 SSH 认证仍在预检阶段完成，预检通过后再离开电脑。

由代理协助启动时，打开本机可见、可交互的终端运行脚本，供发布者在需要时输入签名 PIN 或 SSH 私钥口令。不要通过聊天传递口令，也不要通过无法交互的后台命令启动需要认证的构建。在仓库根目录可执行：

```powershell
Start-Process -FilePath "powershell.exe" -WorkingDirectory "D:\88250\siyuan" -ArgumentList '-NoExit', '-Command', 'python -u -X utf8 scripts/build-release.py --appx --execute'
```

WSL 同步时会自动执行 `git fetch`。未配置 `SIYUAN_WSL_SSH_PASSPHRASE` 时，可按提示输入私钥口令。不要把 SSH 口令填入 `CODE_SIGN_KEY`。若日志停在 `git fetch`，先查看交互终端是否等待认证，不要重复启动构建；认证完成后脚本继续执行。`--signing-ui` 仅将 Windows 签名改为系统认证弹窗，不能代替 WSL 的 SSH 终端交互。

补充：需要单独构建某个平台或排查构建问题时，可选择对应命令：

```powershell
python -X utf8 scripts/build-release.py --platforms windows --appx --execute
python -X utf8 scripts/build-release.py --platforms linux --execute
python -X utf8 scripts/build-release.py --platforms android --execute
python -X utf8 scripts/build-release.py --platforms harmony --execute
```

脚本自动构建、复制移动端内核和资源，各平台产物生成后立即收集到桌面 `siyuan` 文件夹，不等待全部平台完成；所有选定平台构建结束后只提示手动校验命令，不自动调用安装包校验器。后续平台构建失败时，已收集的包仍保留；构建成功不代表安装包已校验通过。Android 官方版命名为 `siyuan-版本号.apk`，例如 `siyuan-3.9.1.apk`。已有同名安装包不会覆盖。脚本不生成或更新 `SHA256SUMS.txt`，也不调用 `checksum.exe`。

实际执行时，脚本在主仓库同级的 `release-records/版本号/时间-随机后缀/` 保存本次记录，例如 `D:\88250\release-records\3.9.1\20260929-093000-xxxxxxxx\`。启动和结束时都会打印完整目录，构建失败后也会保留。可用 `--records-dir` 指定记录根目录；记录须与源码仓库、安装包目录及系统临时目录分开。仅预览计划不会创建记录。

| 文件 | 内容 |
| --- | --- |
| `build.log` | 带时间的脚本输出、构建命令输出和错误信息，同时保留终端显示 |
| `progress.json` | 总体状态、各阶段状态、开始与结束时间、耗时、已收集产物路径、最后执行的命令及失败原因 |

进度文件在阶段开始、结束、命令执行及产物收集时原子更新，Windows AMD64 和 ARM64 分别记录。状态为 `pending`（未开始）、`running`（进行中）、`succeeded`（完成）、`failed`（失败）或 `interrupted`（收到中断）。总体及平台阶段完成仅表示构建和收集完成，不包含安装包校验阶段，也不自动生成校验报告；需要报告时，单独运行 `verify-release.py check` 并指定 `--report`。按 Ctrl+C 时记录中断状态；进程被强制结束或机器断电时，文件可能停留在 `running`，不能据此认为仍在运行。当前记录用于查看和排查，不自动续跑或复用产物。

未配置 SSH 口令时，SSH 拉取保留直接终端交互，不采集认证命令的终端输出或键盘输入；日志记录命令和退出结果。内部查询命令的返回内容不直接写入日志，也不保存环境变量、私钥口令或 YubiKey PIN。

### 6. 汇总其他平台产物

macOS、iOS 在对应构建机器上完成构建和签名。macOS 完成公证并收集双架构 DMG；iOS 同步内核、资源及 changelogs，确认版本号后完成上架构建。Windows 编排脚本不执行这两个平台的构建。

将其他机器上需要分发的安装包收集到桌面 `siyuan` 后，再进行最终检查。iOS 在对应平台完成验收后直接上传 App Store，不收集 IPA 到桌面目录，也不使用本脚本校验。

### 7. 发布前再次检查

人工确认以下安装包齐全，分平台构建时可以暂时缺包，最终发布前必须收齐：

| 平台 | 必需产物 |
| --- | --- |
| Windows | AMD64、ARM64 两个 NSIS 安装包 |
| Linux | AMD64、ARM64 各包含 AppImage、tar.gz、deb、rpm 和对应的 `.AppImage.zsync`，共八个包和两个更新文件 |
| macOS | Intel、Apple Silicon 两个 DMG |
| Microsoft Store | 两个架构的 Appx |
| Android | 官方版、国内渠道 APK，以及 Google Play、华为渠道 AAB，共四个包 |
| 鸿蒙 | 已签名 APP（`siyuan-harmony-default-signed.app`） |

核对版本、平台和架构后，在仓库根目录执行：

```powershell
python -X utf8 scripts/verify-release.py check --version 3.9.1
```

校验器已检查必需前端入口，整套前端漏打包会报错。当前架构检查并不完整，也不检查此次应发布的平台是否齐全，因此不能代替上面的人工核对；校验器不验证 `SHA256SUMS.txt`。

AppImage 内嵌的更新信息按架构匹配文件，正式版使用 `latest`，开发版使用 `latest-pre`。每个 `.AppImage.zsync` 都要和同名 AppImage 一起发布。校验器会检查下载地址、文件名、大小、SHA-1 和分块校验表长度。重新打包后需要使用同次构建生成的更新文件。

### 8. 手动生成校验和

全部产物收齐并校验通过后，在桌面 `siyuan` 目录中手动执行自己的 `checksum.exe`，生成 `SHA256SUMS.txt`。确认清单包含两个 `.AppImage.zsync` 文件。后续添加或替换安装包或更新文件后，需重新检查并再次手动生成。上传时使用这份最终清单。

### 9. 手动发布与上架

在 GitHub 创建发布 PR，来源分支选择 `dev`，目标分支选择 `master`，确认来源提交就是步骤 1 记录的构建提交。正式发布允许直接使用 `dev` 作为 PR 来源；普通开发 PR 仍使用独立任务分支并合入 `dev`。[分支检查工作流](../.github/workflows/target-branch.yml) 已通过 `exclude: dev` 支持该发布流程，其他来源分支向 `master` 提 PR 时会被自动改为合入 `dev`。

检查通过后使用 **Create a merge commit** 合并发布 PR，保留 `dev` 的完整提交历史，避免长期分支反复 squash 导致后续 PR 重复列出旧提交。仓库设置须启用 **Allow merge commits**；如果设置不允许，报告限制并停止合并，不要为发布 PR 改用 squash 或 rebase。通过 PR 更新 `master`，无需直接向 `master` 推送。

合并后获取最新 `master`，将下面的 `<构建提交的完整 SHA>` 替换为步骤 1 记录的完整 SHA，核对其文件树与构建提交一致；差异检查必须无输出且退出码为 `0`，存在差异时停止发布并核对原因：

```powershell
git fetch origin master
$releaseCommit = "<构建提交的完整 SHA>"
git diff --exit-code $releaseCommit origin/master
```

在 GitHub 创建 Release 时输入新标签 `v3.9.1`，选择创建新标签，目标分支选择 `master`，核对目标提交。发布 Release 时由 GitHub 创建标签，无需在本地手动打标签或推送标签。已有同名标签时先核对其指向，不覆盖或重复创建。

- 将公开分发的安装包、两个 `.AppImage.zsync` 和最终的 `SHA256SUMS.txt` 上传至 `siyuan-note/siyuan` 的 GitHub Release，核对版本、目标提交和文件名后公开正式版
- 确认正式版标签已创建，并检查 [Release Docker Image](../.github/workflows/dockerimage.yml) 的运行状态；该工作流监听 `v*` 标签推送，正式版同时更新 `latest`，预发行版只发布版本标签，仅合并分支不会触发
- 通过下载域名下载安装包并核对摘要
- 上传百度网盘
- 链滴登录 `siyuan` 账号发布公告
- 同步 Gitee
- 修改并部署 Rhy，粘贴最终的 `SHA256SUMS.txt`
- 部署 Index（版本更新、构建和推送已由发布准备的 `--publish --execute` 完成）
- 完成小米、华为、荣耀、OPPO、vivo、App Store、Microsoft Store、腾讯应用宝、Google Play、360 和腾讯电脑管家等应用市场上架

Docker 工作流会先解析或构建独立的 ONNX 运行库镜像，再向应用构建传入 `ONNX_IMAGE=<仓库>@sha256:<摘要>`。产物键包含目标平台、Alpine 基础镜像、ONNX 源码及版本、工具链修订、编译脚本和工具链文件；应用源码、应用版本和 Go 工具链变化不会使 ONNX 产物失效。更新系统编译工具包时须递增 `ONNX_TOOLCHAIN_REV`，实际包版本保存在产物的 `onnx-toolchain.txt` 中。解析失败、认证失败或产物元数据不匹配时停止发布，不回退到其他版本。

ARM32 的 ONNX 编译使用构建机原生 Clang、目标 Alpine 开发文件和从锁定依赖编译的原生 `protoc`，避免在 QEMU 下执行 C++ 编译器；最终安装包仍须完成原有的逐平台真实 OCR 和笔记本读写验收。独立产物保留 ONNX 许可证及第三方声明。构建日志和产物解析报告随平台记录一起上传。首次验证应包含 ARMv7 冷构建、相同输入复用、应用改动后复用，以及 ONNX 输入变更后失效；对应脚本回归通过 `python -m unittest discover -s scripts -p test_docker_release.py` 运行。

Docker 工作流收尾时会清理 `build-<runId>-<attempt>-<platform>` 和 `build-<runId>-<attempt>-verified` 候选标签：本次发布成功时，立即清理仓库内全部候选标签，包括此前失败或取消运行遗留的候选。本次运行未发布成功时保留候选，供重试和排查；下一次成功发布的收尾会一并清除。`v*`、`latest`、`buildcache-*` 和 `onnx-*` 标签不参与清理，不改变缓存仓库和并行构建方式。清理使用现有 `DOCKER_HUB_USER`、`DOCKER_HUB_PWD` Secrets，凭据须具有标签删除权限；清理失败不改变发布结果，可在 `Clean up build candidate tags` 任务中检查日志。`scripts/cleanup-docker-tags.py` 默认仅预览，传入 `--execute` 才会删除标签；该操作不承诺回收共享镜像层占用的存储。

`release.liuyun.io` 通过 Cloudflare Worker `siyuan-release` 从正式版安装包文件名提取版本号，代理 GitHub Release 下载：

```text
公开下载地址：https://release.liuyun.io/siyuan/siyuan-3.9.1-win.exe
GitHub 源地址：https://github.com/siyuan-note/siyuan/releases/download/v3.9.1/siyuan-3.9.1-win.exe
```

预发布安装包及 `SHA256SUMS.txt` 使用 GitHub Release 地址。

上架应用市场：

- [小米](https://dev.mi.com/distribute)
  下面这几个一般情况下不需要单独传，小米上发布以后会自动同步发布
  - [荣耀](https://developer.honor.com/)
  - [OPPO](https://open.oppomobile.com/)
  - [vivo](https://dev.vivo.com.cn/appLists)
- [华为](https://developer.huawei.com/consumer/cn/service/josp/agc/index.html#/myApp)
- [iOS](https://appstoreconnect.apple.com/apps/1583226508/appstore)
- [微软](https://partner.microsoft.com/en-us/dashboard/windows/overview)
- [腾讯应用宝](https://app.open.qq.com/p/app/detail?appId=1112307632)
- [Google Play](https://play.google.com/console/developers)
- [360软件开放平台](https://open.soft.360.cn/softlist.php)
- [腾讯电脑管家软件开放平台](https://guanjia.qq.com/software-platform/softwarelibrary)

### 10. 将发布历史同步回 dev

正式发布后、继续开发前，在工作区干净的 `dev` 上获取最新远端提交，将已发布的 `master` 合并回 `dev` 并推送。使用普通合并保留两边历史，不重置或强推 `dev`。如果发布后两边没有新增代码改动，同步前后的文件树应完全相同；存在其他改动或冲突时先核对并处理。

历史上使用 squash 的发布也需要这次同步，它能让 `dev` 包含发布提交并更新共同祖先，但不会消除原始提交在后续 PR 提交列表中的重复。后续发布统一使用普通合并，让这些原始提交进入 `master` 的历史。

推送后分别核对本地和远端 `dev` 的提交，确认两者一致且包含已发布的 `master` 提交。

### 11. 清理发布产物

发布完成、确认桌面 `siyuan` 中的安装包已收齐并校验通过后，停止所有构建任务，在 Windows 主仓库执行：

```powershell
# 预览清理路径
python -X utf8 scripts/clean-release.py

# 实际清理
python -X utf8 scripts/clean-release.py --execute
```

脚本清理发布脚本留下的系统临时构建目录、本地及 WSL 的 `app/build`、Linux 内核目录，以及 Android、鸿蒙工程中的构建输出。保留 Android 工程中的 `app/libs/kernel.aar`、`app/src/main/assets/app.zip`，保留鸿蒙工程中的 `entry/libs/` 内核库及头文件、`entry/src/main/cpp/include/` 公共头文件和 `entry/src/main/resources/rawfile/app.zip`，同时保留本地及 WSL 的 `kernel/harmony/` 内核库及头文件。桌面 `siyuan`、受 Git 管理的文件、源码、签名配置、依赖和工具缓存、开发前端 `app/stage/build` 均保留。系统临时构建目录中的副本仍随临时目录清理，不影响移动端工程中已复制的文件。

自定义过构建参数时，清理时传入相同的 `--android-dir`、`--harmony-dir`、`--wsl-distro`、`--wsl-user`、`--wsl-repo`；使用自定义收集目录时，必须同时传入 `--output` 保护该目录，使用自定义记录目录时传入相同的 `--records-dir`。默认的 `release-records` 发布记录始终保留。`--skip-wsl` 可只清理 Windows 本地。脚本拒绝越界路径、与保留目录重叠的目标以及自身或上级为链接的清理入口；构建目录内部的符号链接和目录联接只删除链接本身，不清理其指向的目录。不会清理其他电脑上的 macOS 或 iOS 构建产物。

### 12. 等待 GitHub Actions 完成并部署用户指南

最后等待本次发布相关的 GitHub Actions 执行完成，确认用于用户指南部署的构建成功、版本与本次发布一致，再部署用户指南。工作流失败时先处理失败原因，成功后再部署。

---

下面是脚本设计和实现相关内容。

## 发布准备脚本说明

- 必须传入目标正式版版本号，脚本将内核 `Mode` 设置为 `prod`，同步各端版本，并依据文档顶部的 `release-version` 标记更新示例；请保留该标记
- Android、鸿蒙版本名称变化时版本代码各加一，同版本重复执行不再递增；可用 `--android-code`、`--harmony-code` 显式指定
- `--publish` 推送各仓库当前分支，不自动切换分支；远端分支必须是本地 HEAD 的祖先，未跟踪文件须先人工处理，不强推或覆盖已有标签
- `--execute` 在版本准备阶段更新官网 `src/siyuan/src/version.pug`，不构建或推送官网；官网工程的 `package.json` 版本不修改
- `--publish --execute` 完成版本准备后，在 `b3log-index/src/siyuan` 执行 `pnpm install --frozen-lockfile` 和 `pnpm run build`，检查中英文页面后提交并推送版本文件和编译页面
- 官网仅允许版本文件和编译页面存在改动，允许新增编译页面；构建或校验失败时保留文件供排查，内容不变时不创建空提交
- 跨仓库发布不是原子操作，失败后检查已完成步骤，再重跑同一命令；已公开版本需要修改内容时使用新的版本号

## 直接检查安装包

把安装包放入桌面 `siyuan` 文件夹，在仓库根目录执行：

```text
python -X utf8 scripts/verify-release.py check
```

默认从包名推断发布版本。版本混杂、包名不含版本，或希望明确检查目标时指定版本：

```text
python -X utf8 scripts/verify-release.py check --version 3.9.1
python -X utf8 scripts/verify-release.py check D:/releases/siyuan --version 3.9.1 --report D:/releases/verification.json
```

报告路径必须是尚不存在的 `.json` 文件。退出码 `0` 表示所有包通过当前检查，`1` 表示失败或无法验证。检查不会运行安装器、内核或包内 JavaScript，不修改安装包；每个包使用独立临时目录，检查后清理。

### 检查内容

- 从 PE、ELF 或 Mach-O 内核中的完整 `SiYuan v… (pdfcpu ` 标识读取版本，该标识由 `kernel/model/export.go` 的 `util.Ver` 编译生成；同时交叉检查可识别的桌面 CLI 完整版本标识，不把任意版本子串当成通过依据
- 检查内核版本与发布版本一致，并识别可判定的内核架构和格式错误
- 检查必需前端入口：桌面包必须包含 `app/index.html`、`app/window.html`、`desktop/index.html`、`mobile/index.html` 和 `export/protyle-method.js`，移动包必须包含 `mobile/index.html` 和 `export/protyle-method.js`，以上路径均相对于 `stage/build/`；整套前端目录缺失也会失败
- 从 HTML 实际引用的 JavaScript 读取 `Constants.SIYUAN_VERSION`，检查前端与内核一致，不使用未被入口引用的新文件掩盖旧入口
- 检查 HTML、CSS 的可解析本地资源引用，以及当前 webpack 的数字分块哈希映射，发现缺失脚本、样式、字体或动态分块
- 检查导出前端版本、语言 JSON、用户指南和正式版当前更新日志；桌面包必须包含资源根目录下的 `app/package.json`，其版本必须与发布版本一致
- 展开 NSIS 内层压缩包、移动端 `app.zip`、AAB、APP 和 Linux 安装包载荷；鸿蒙仅支持 APP，解包其内部 HAP 以检查内核与资源，不支持单独校验 HAP 文件
- macOS 不依赖本机存在对应构建产物；7-Zip 无法完整提取时明确失败
- 解包时跳过符号链接，避免 Windows 提取 AppImage 等包时因创建链接权限不足而失败；普通文件解包错误仍会报错，必需入口、内核或被引用资源缺失也不会通过，链接本身不在校验范围内

当前回归测试主要使用模拟安装包，配置加载测试使用本机已安装的 Electron Builder。尚无随文档维护、可核验的真实安装包验收记录，不据此宣称任一平台的当前版本已经通过真实包验证。正式使用前应分平台验收，并保留包版本、SHA256、工具版本及检查报告；测试通过不等于实际构建、签名或安装成功。

### 检查边界

仅凭安装包不能证明“同一版本号多次构建中，这是最后一次构建”，也不能证明所有资源与当前源代码逐字节一致。脚本能发现旧版本内核、旧版本前端和可解析引用缺失。没有统一发布标识的图标、第三方库版本，以及任意运行时拼接的 URL，不能全部自动判定。

未知文件或目录、空目录、解包失败和无法识别版本均不算通过。`checksum.exe`、`SHA256SUMS.txt`、`.blockmap`、YAML 更新元数据及可选基准 JSON 不作为安装包处理。独立检查脚本目前不验证校验和清单、签名、证书或原生外壳功能，也不推断此次应发布哪些平台。

## 自动构建参数与行为

### 参数与预检

- 脚本检查内核 `Ver`、`Mode`、Android、鸿蒙版本，以及启用 Appx 时的清单版本，不自动修改版本号或 `versionCode`
- `--platforms` 接受逗号分隔的平台名称，可选 `windows`、`linux`、`android`、`harmony`；默认构建四个平台，Appx 需额外指定 `--appx`
- `--output` 可指定产物收集目录，默认桌面 `siyuan`；脚本不覆盖已有同名安装包
- `--records-dir` 可指定持久化记录根目录，默认主仓库同级 `release-records`；每次执行创建独立目录，保存日志和阶段进度，清理发布产物时保留
- Windows 在预检前优先读取进程环境变量 `CODE_SIGN_KEY`，其次兼容进程变量 `SIYUAN_SIGNING_PIN`，再读取 Windows 用户变量 `CODE_SIGN_KEY`，均未设置时提示隐藏输入。脚本从自身环境移除这两个签名变量，不写入命令行参数、配置文件或发布记录；`--signing-ui` 可沿用系统 PIN 弹窗
- 脚本保留现有 Android 与鸿蒙签名配置，不读取或输出这些配置里的密码
- WSL 默认用户 `d`、仓库 `/home/d/88250/siyuan`，可通过 `--wsl-user`、`--wsl-repo`、`--wsl-distro` 调整；Linux 或鸿蒙构建预检时自动同步到 Windows 的确切提交，受检查的构建输入须一致，自动同步条件见步骤 2
- Android、鸿蒙仓库默认在思源仓库同级，可用 `--android-dir`、`--harmony-dir` 调整；构建工具路径可用 `--arm64-cc`、`--deveco` 调整；`--sevenzip` 仅传入完成后提示的手动校验命令，构建时不检查或调用该工具

### 流程

- 本地前端生产构建一次，Linux 前端在 WSL 中构建
- Windows 在全新目录构建两个架构内核，生成临时 Electron Builder 配置启用证书签名，不修改仓库 YAML，不复用开发内核目录；默认生成两个 NSIS 包并检查 Authenticode 签名
- Windows 资源工具固定为 `goversioninfo v1.7.0`：先检查 `GOBIN`（未设置时为 `GOPATH/bin`）下的工具及其 Go 模块版本，匹配时直接复用，仅缺失或版本不符时安装该固定版本，安装后再次验证；不在每次构建时查询 `latest`
- Linux 调用现有 `scripts/linux-build.sh --target=all`，收集双架构 TAR、AppImage、DEB、RPM 共八个包和两个 `.AppImage.zsync` 文件
- Android 在本次临时目录生成新 AAR，确认内核版本和架构后复制到工程；生成并复制新 `app.zip`，再运行 `gradlew clean buildReleaseTask` 生成四个渠道包；官方版收集为 `siyuan-版本号.apk`（例如 `siyuan-3.9.1.apk`），不带 `official` 或 `release` 后缀，其他渠道保持原文件名
- 鸿蒙仅构建并复制 ARM64 真机内核，不构建 x86_64 模拟器内核；release 工程须保持 ARM64 ABI 筛选及排除 x86_64 库的配置。使用同一份新 `app.zip`，通过 Hvigor release 模式执行 `assembleApp`，对应 DevEco Studio 的“构建 - 编译 Hap(s)/APP(s) - 编译 APP(s)”，只收集 `build/outputs/default/siyuan-harmony-default-signed.app`，缺少签名产物时失败，不收集 `unsigned.app` 或单独的 HAP
- 鸿蒙内核通过 `scripts/harmony-kernel-build.sh` 构建，复用开发部署流程的独立 Go 工具链适配；Linux 打包期间的后台编译和单独鸿蒙构建均使用该入口。工具链副本及三处源码适配见[贡献指南](../.github/CONTRIBUTING.zh-CN.md#harmony)，不修改系统 Go 或共享模块缓存
- 每条命令失败立即停止，产物必须是本次生成，复制时再次核对摘要
- 鸿蒙的 `entry/libs/arm64-v8a/` 只接收 `libkernel.so`，头文件从 ARM64 构建目录同步到 `entry/src/main/cpp/include/`；`libkernel.h` 必须为本次生成，`lan_sync_bridge.h` 若由构建目录提供则同步，否则保留工程中维护的版本，缺少必需头文件时停止构建
- 各平台产物生成后立即复制到桌面 `siyuan`，不覆盖同名包；构建完成后单独运行 `verify-release.py check` 检查收集目录，构建失败时保留已复制的包。需要重新构建同名包时，先人工移走旧包；校验失败修复后可直接对桌面目录重跑 `verify-release.py check`。保留已有的 `SHA256SUMS.txt`，校验和清单由发布者最终手动生成
- 构建目录保留在系统临时目录，控制台打印实际路径，失败后可检查并取回产物；不会自动提交、推送、打标签、上传或发布公告

### YubiKey PIN

默认通过 Windows 智能卡驱动和 Authenticode 接口自动签名，支持 CNG 的 RSA、ECDSA 签名密钥。启动时读取一次 PIN，预检将已有的 AMD64 elevator EXE 复制到临时目录，验证 PIN 后对副本执行 SHA256 签名、时间戳请求和验签，通过后才开始耗时构建；原文件保持不变，临时副本在成功或失败后均删除。PIN 仅在进程内存中暂存，经签名子进程的标准输入传递，不写入文件或日志。每个发布文件仍单独签名并检查证书和时间戳；预检通过不保证后续网络或设备状态不变。失败时仅输出阶段、错误码和签名状态，不输出凭据或异常原文；仅设备通信中断自动重试一次，PIN 错误立即停止。

`CODE_SIGN_KEY` 的值是 YubiKey 签名 PIN。若修改了 Windows 用户环境变量，旧终端可能仍保留之前的值，请在刷新环境后重新启动终端。不要打印变量值。仍需保持签名设备连接；脚本不改变 PIN 或触摸策略，需要触摸的密钥不能完全无人值守。若驱动不支持自动认证，可添加 `--signing-ui` 沿用系统弹窗。

自动签名对每个文件使用同目录临时副本：签名期间禁止原文件写入，副本签名后独立检查签名、证书和时间戳，并确认原文件哈希未变化，才原子替换原文件。失败时保留原文件并删除临时副本，不以重签或忽略 `HashMismatch` 代替验证。安装包收集前仍执行最终验签。

默认按现有证书主题选择有效代码签名证书；多张证书时用 `--certificate-sha1` 指定 40 位公开指纹，它不是密码。SignTool 的 `/p` 是证书文件密码选项，不能当成通用 YubiKey PIN 参数。参见 [Yubico 驱动说明](https://www.yubico.com/support/download/smart-card-drivers-tools/) 和 [SignTool 文档](https://learn.microsoft.com/en-us/windows/win32/seccrypto/signtool)。

## 可选的完整摘要基准

通常无需使用。如果将来要比较同版本号的字节差异，可以从可信构建产物生成基准，使用 `check --baseline` 显式启用。基准比对在普通检查通过后执行，不跳过包名、内核版本和架构、前端版本、资源引用或桌面外壳元数据检查。不能从待验包反向生成基准。

以 Android 为例，先从本次构建日志取得“本次构建目录”，替换下面的 `$releaseWork`。新构建的 AAR 位于该目录的 `android/kernel.aar`，用于打包的资源归档位于 `mobile/app.zip`。不要使用主仓库的 `kernel/kernel.aar` 或未筛选的 `app/`，它们可能是旧产物或包含未打包的历史更新日志。

```powershell
$releaseWork = "C:\Users\DL882\AppData\Local\Temp\siyuan-release-3.9.1-实际目录后缀"
$resources = Join-Path $releaseWork "baseline-resources"
$baseline = Join-Path $releaseWork "android-arm64.release-baseline.json"
Expand-Archive -LiteralPath (Join-Path $releaseWork "mobile/app.zip") -DestinationPath $resources
python -X utf8 scripts/verify-release.py baseline --version 3.9.1 --target android-arm64 --kernel (Join-Path $releaseWork "android/kernel.aar") --resources $resources --output $baseline
python -X utf8 scripts/verify-release.py check ../siyuan-android/app/build-release/siyuan-3.9.1-all --version 3.9.1 --baseline $baseline
```

上述资源解压目录和基准文件应使用尚不存在的路径，Android 检查目录须与本次工程路径和版本一致。此示例只检查 Android 四渠道包；检查混合平台目录时，须重复传入 `--baseline` 提供各平台所需基准。

资源目录必须对应实际打包的集合。桌面包筛选外观文件并裁剪更新日志，不能直接比较未筛选的 `app/`；签名或原生库处理也可能改变内核摘要。出现摘要差异时应核对可信构建过程，选取对应处理阶段的可信产物，不能从待验安装包反向生成基准以消除差异。

## 回归测试

```text
python -X utf8 -m unittest discover -s scripts -p "test_*release.py"
```
