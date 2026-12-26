# Windows 开发与验证

[文档首页](README.md) · [安装环境与首次启动](../README.zh-CN.md#在-windows-上构建和运行) · [播放验证](qa/playback-core-quality-validation.md)

## Modern .NET / VS2026

常规编译、发布与注册默认包含 Dolby Vision Profile 5 支持，输出至 `bin/Dv5`。运行关闭对照时，直接给 `Build-NoiraModernUwp.ps1` 和 `Register-NoiraModernUwp.ps1` 传 `-DisableDv5`。商店候选包保留关闭配置。详见 [DV5 构建隔离](../tools/harness/integration/README.md)。

使用 .NET SDK 10、Visual Studio 2026 和 `NoiraPlayer.sln`。在仓库根目录运行 PowerShell。只编译时用 `Build`，需要在本机调试时再发布并注册 Debug 包。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target Build -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Register-NoiraModernUwp.ps1 -Configuration Debug -Platform x64 -Launch
```

注册会替换当前用户的同标识应用，可能关闭正在运行的实例。多工作树共享注册位置，验证前确认启动的是目标构建。只检查现有发布布局时，用 `-SkipBuild -ValidateOnly` 替换 `-Launch`。

单独更新已注册的 Debug 包里的 Web 页面时，在目标目录内创建临时文件再替换，避免从其他目录移入文件时丢失应用的读取权限。检查 `WebCode/index.html` 和新资源是否继承了安装目录的应用包权限。冷启动后，确认本次启动的 `LocalState/input-diagnostics.log` 出现 `web input transport ready`，再在客户端窗口确认目标页面可见，并实际进入子页面后返回。进程存活和文件内容一致都不能证明页面已加载。

## 公共模型与协议

WebBridge 请求、应答、事件、嵌套结构，以及双方读取的 Emby 原始数据，必须先在 `contracts/` 定义。原来只有一端使用的模型，在第二端开始使用前提取共享部分。Web 视图状态和原生业务对象仍可各自维护。

1. 在 `bridge/messages.schema.json` 或 `emby/models.schema.json` 的 `$defs` 添加字段和引用。按需在 `manifest.json` 登记命令与请求、结果的对应关系，或登记事件和 Emby 响应。命令接入宿主分支及对应的 `Wire.Reply…`，在 Web 端通过 `requestBridge` 推导结果。
2. `required` 区分必填与可选，`x-nullable` 允许宿主空值，`x-web-null` 标明 Web 空值。`x-init` 保留 C# 初始值，`x-target` 限制单端读取的字段，`x-json-element` 保留宽松解析，`int64` 供原生 ticks 使用。保持缺失、空值、0、−1 的原有差异。共享测试样本在 `tests/contracts/`，例如缺少 Index 的音轨在 Web 被忽略，原生保留默认 0。
3. 运行以下命令。只读检查不修改产物。提交定义、两端生成物、消费代码与脱敏样本。生成目录为 `src/NoiraPlayer.Core/Generated` 和 `src/NoiraPlayer.Web/src/generated`。

```powershell
Set-Location -LiteralPath (git rev-parse --show-toplevel)
node tools/contracts/run.mjs generate
node tools/contracts/run.mjs check --web
node --test tools/contracts/guard.test.mjs
dotnet test tests/NoiraPlayer.Core.Tests
npm --prefix src/NoiraPlayer.Web run typecheck
npm --prefix src/NoiraPlayer.Web test
```

`contracts/v1.json` 是单独审阅的历史兼容快照。生成命令不会改写它。删除、改名、缩窄字段、更改枚举或增加必填项需要独立版本和新旧互通测试。新增可选字段通过验收后再纳入保护范围。结构检查可以拦截常见手写副本和绕过收发入口的调用，无法判断全部语义等价关系。评审时检查新增解析器、类型断言和跨端调用，并保留授权、路径和会话校验。

## 选择检查范围

| 目标 | 覆盖范围 |
| --- | --- |
| `Check` | 按配置检查构建、Native AOT 发布、注册与启动。发布时处理 IL2xxx、IL3xxx 警告 |
| `PlaybackCheck` | 单一播放专项诊断，需要可用会话与样本，不能签收整包 |
| `CutoverCheck` | 先检查 Release，再检查并保留 Debug 包，调用统一 Harness 深测一次 |

日常验收只用 `node tools/harness/run.mjs`（`--plan` 预览，`--full` 强制深测）。合并前 CutoverCheck 复用同一判定，不另做选片和重试。先确认可用的开发包与固定测试片单；默认会真实播放并产生进度。见[统一入口与证据边界](../tools/harness/README.md)、[UI 变更完成条件](qa/design-conformance-checklist.md#ui-变更完成条件)。

按需要选一条执行。桌面检查通过后，仍需单独核对 [Xbox 显示与播放](native-playback-smoke-tests.md)。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target Check -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target Check -Configuration Release -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target PlaybackCheck -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target CutoverCheck -Platform x64
```

## 定位播放回归

换机时按[本地 Emby 实验](qa/local-emby-lab.md)初始化。每位维护者单独指定片源，服务器数据、账号、样片与网络配置留在本机。

先区分宿主与工具链、评测工具、原生诊断、播放策略四类问题。先复现并分类，再决定修复位置。

| 对照条件 | 优先排查 |
| --- | --- |
| 同一媒体、同一播放代码，只换工具链 | 构建、依赖、注册、Native AOT 和宿主行为 |
| 同一工具链、同一媒体，只换播放策略 | 检查两轮执行证据，比较实际播放指标 |
| 播放正常但报告缺失或字段不一致 | 逐层核对原生快照、WinRT 映射、App 采集和评测工具 |

工具链变更只处理构建、宿主接入和诊断。选源、转码与直连策略、解码重试、缓冲饥饿和帧节奏的行为修复应独立提交，用[同一组样本复测](qa/playback-core-quality-validation.md#比较候选版本)。
