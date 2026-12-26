# Windows 开发与验证

[文档首页](README.md) · [安装环境与首次启动](../README.zh-CN.md#在-windows-上构建和运行) · [播放验证](qa/playback-core-quality-validation.md)

## 工作树与合并

主目录保留在 `main`。先在主目录运行 `git worktree list`，已有任务工作树时直接复用。新任务从 `origin/main` 开始，按[分支命名与评审规则](../AGENTS.md#worktrees-and-reviews)选择前缀。下例用 `fix/audio-resume` 作为分支名，工作树目录为 `.worktrees/audio-resume`。

```powershell
git fetch origin
git worktree add --no-track -b fix/audio-resume .worktrees/audio-resume origin/main
Set-Location -LiteralPath .worktrees/audio-resume
node tools/harness/run.mjs --plan
```

需要真实账号时按[样本配置](qa/private/README.md)设置 `NOIRA_QA_CONFIG`，只传主目录中配置文件的绝对路径。自查改动和测试结果，完成独立评审。只推送任务分支，通过 PR 合入 `main`。

在 GitHub 确认 PR 已合并后，回到主目录，用 `git status --short --branch` 确认仍在 `main` 且工作区干净，然后同步主干。

```powershell
git fetch origin
git merge --ff-only origin/main
```

### 清理工作树

PR 合并后仍保留工作树。用户明确说任务已完成或允许清理后，再检查任务提交、目录和安装位置。

```powershell
git -C .worktrees/audio-resume log --oneline origin/main..HEAD
git -C .worktrees/audio-resume status --short --ignored
Get-AppxPackage -Name '*Noira*' | Select-Object Name, InstallLocation
```

检查仍使用该目录的进程和已注册应用。逐项确认尚未合入的提交、未跟踪文件和忽略项，保留独有的工作与验证记录。有疑问就保留工作树。确认安全后执行 `git worktree remove .worktrees/audio-resume`，再用 `git worktree list` 核对。

## Modern .NET / VS2026

常规编译、发布、注册和商店候选包默认包含 Dolby Vision Profile 5 支持，输出至 `bin/Dv5`。仅在明确需要审核预案时给 `Build-NoiraModernUwp.ps1` 传 `-DisableDv5`。

使用 .NET SDK 10、Visual Studio 2026 和 `NoiraPlayer.sln`。在仓库根目录运行 PowerShell。只编译时用 `Build`，需要在本机调试时再发布并注册 Debug 包。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target Build -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Register-NoiraModernUwp.ps1 -Configuration Debug -Platform x64 -Launch
```

注册可能替换当前用户的同标识应用。如有 Noira 实例正在运行，脚本会拒绝注册。多工作树共享注册位置，验证前确认启动的是目标构建。用 `-SkipBuild -ValidateOnly` 可从已有发布产物新建一次性布局并校验。此操作不注册应用，也不覆盖现有布局。

单独更新已注册的 Debug 包里的 Web 页面时，在目标目录内创建临时文件再替换，避免从其他目录移入文件时丢失应用的读取权限。检查 `WebCode/index.html` 和新资源是否继承了安装目录的应用包权限。冷启动后，确认本次启动的 `LocalState/input-diagnostics.log` 出现 `web input transport ready`，再在客户端窗口确认目标页面可见，并实际进入子页面后返回。进程存活和文件内容一致都不能证明页面已加载。

## 公共模型与协议

WebBridge 请求、应答、事件、嵌套结构，以及双方读取的 Emby 原始数据，必须先在 `contracts/` 定义。原来只有一端使用的模型，在第二端开始使用前提取共享部分。Web 视图状态和原生业务对象仍可各自维护。

1. 在 `bridge/messages.schema.json` 或 `emby/models.schema.json` 的 `$defs` 添加字段和引用。按需在 `manifest.json` 登记命令与请求、结果的对应关系，或登记事件和 Emby 响应。命令接入宿主分支及对应的 `Wire.Reply…`，在 Web 端通过 `requestBridge` 推导结果。
2. `required` 区分必填与可选，`x-nullable` 允许宿主空值，`x-web-null` 标明 Web 空值。`x-init` 保留 C# 初始值，`x-target` 限制单端读取的字段，`x-json-element` 保留宽松解析，`int64` 供原生 ticks 使用。保持缺失、空值、0、−1 的原有差异。共享测试样本在 `tests/contracts/`，例如缺少 Index 的音轨在 Web 被忽略，原生保留默认 0。
3. 运行以下命令。只读检查不修改产物。提交定义、两端生成物、消费代码与脱敏样本。生成目录为 `src/NoiraPlayer.Core/Generated` 和 `src/NoiraPlayer.Web/src/generated`。

```powershell
Set-Location -LiteralPath (git rev-parse --show-toplevel)
node tools/contracts/run.mjs generate
node tools/harness/run.mjs --module core
```

`contracts/v1.json` 是单独审阅的历史兼容快照。生成命令不会改写它。删除、改名、缩窄字段、更改枚举或增加必填项需要独立版本和新旧互通测试。新增可选字段通过验收后再纳入保护范围。结构检查可以拦截常见手写副本和绕过收发入口的调用，无法判断全部语义等价关系。评审时检查新增解析器、类型断言和跨端调用，并保留授权、路径和会话校验。

## 选择检查范围

`Build-Noira.ps1` 只负责编译和发布。使用 `-Target Publish -Configuration Release` 发布常规应用时，Native AOT 裁剪或编译警告（IL2xxx、IL3xxx）会阻止发布。安装、注册与自动化验证分别执行。

在仓库根目录使用 [统一测试入口](../tools/harness/README.md)。先用 `--plan` 预览变更影响，也可追加到任一功能命令中检查即将执行的用例。

| 验证目标 | 命令 |
| --- | --- |
| Core、Native、Web 单测，脚本、类型和共享协议 | `node tools/harness/run.mjs --module core` |
| 浏览器焦点、布局和原生输入 | `node tools/harness/run.mjs --module focus` |
| 真实账号的多线路、重启恢复与播放切线 | `node tools/harness/run.mjs --module routes --target qa` |
| 单独复核 DV5 首播与续播 | `node tools/harness/run.mjs --case remote-dv5 --target qa` |
| 完整 Windows 功能回归 | `node tools/harness/run.mjs --full --target qa` |
| 单独比较 Web 切页性能 | `node tools/harness/run.mjs --perf --case focus-web` |

应用回归使用已安装且与当前代码匹配的普通 Release 包，脚本从外部操作界面，不替换应用。真实播放会更新测试账号的观看记录。完整回归还需要[本地 Emby 实验](qa/local-emby-lab.md)。功能回归与性能比较分别报告。另见 [UI 变更完成条件](qa/design-conformance-checklist.md#ui-变更完成条件)和 [Xbox 显示与播放](qa/xbox-playback.md)。

需要跳过选片步骤定位播放器问题时，使用[单个场景采集](qa/playback-core-quality-validation.md)中的 Debug 指令。保存 `Write-AppQualityRunCommand.ps1 -SummaryPath` 生成的指令摘要，将它交给 `Export-AppQualityRunReports.ps1 -CommandSummaryPath` 并指定空输出目录。导出工具核对应用包、采集时间、片源和运行样本。`-RequireQualityPass` 在质量结果未通过时保留报告并返回错误。此类诊断只能说明目标场景，主页导航、选片和续播仍通过 Release 界面验证。

## 定位播放回归

换机时按[本地 Emby 实验](qa/local-emby-lab.md)初始化。每位维护者单独指定片源，服务器数据、账号、样片与网络配置留在本机。

先区分宿主与工具链、评测工具、原生诊断、播放策略四类问题。先复现并分类，再决定修复位置。

| 对照条件 | 优先排查 |
| --- | --- |
| 同一媒体、同一播放代码，只换工具链 | 构建、依赖、注册、Native AOT 和宿主行为 |
| 同一工具链、同一媒体，只换播放策略 | 检查两轮执行证据，比较实际播放指标 |
| 播放正常但报告缺失或字段不一致 | 逐层核对原生快照、WinRT 映射、App 采集和评测工具 |

工具链变更只处理构建、宿主接入和诊断。选源、转码与直连策略、解码重试、缓冲饥饿和帧节奏的行为修复应独立提交，用[同一组样本复测](qa/playback-core-quality-validation.md#比较候选版本)。
