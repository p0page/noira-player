# Windows 开发与验证

[文档首页](README.md) · [安装环境与首次启动](../README.zh-CN.md#在-windows-上构建和运行) · [播放验证](qa/playback-core-quality-validation.md)

## Modern .NET / VS2026

使用 .NET SDK 10、Visual Studio 2026 和 `NoiraPlayer.sln`。在仓库根目录运行 PowerShell。只编译时用 `Build`，需要在本机调试时再发布并注册 Debug 包。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target Build -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Register-NoiraModernUwp.ps1 -Configuration Debug -Platform x64 -Launch
```

注册会替换当前用户的同标识应用，可能关闭正在运行的实例。多工作树共享注册位置，验证前确认启动的是目标构建。只检查现有发布布局时，用 `-SkipBuild -ValidateOnly` 替换 `-Launch`。

## 选择检查范围

| 目标 | 覆盖范围 |
| --- | --- |
| `Check` | 按配置检查构建、Native AOT 发布、注册与启动。发布时处理 IL2xxx、IL3xxx 警告 |
| `PlaybackCheck` | 完整应用的播放质量检查，需要可用会话与样本 |
| `CutoverCheck` | 合并前组合检查，覆盖 Debug、Release 和严格播放验证 |

The modern-only cutover gate (`CutoverCheck`) is the primary local readiness gate.

按需要选一条执行。桌面检查通过后，仍需单独核对 [Xbox 显示与播放](native-playback-smoke-tests.md)。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target Check -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target Check -Configuration Release -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target PlaybackCheck -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Build-Noira.ps1 -Target CutoverCheck -Platform x64
```

## 定位播放回归

先区分宿主与工具链、评测工具、原生诊断、播放策略四类问题。先复现并分类，再决定修复位置。

| 对照条件 | 优先排查 |
| --- | --- |
| 同一媒体、同一播放代码，只换工具链 | 构建、依赖、注册、Native AOT 和宿主行为 |
| 同一工具链、同一媒体，只换播放策略 | 检查两轮执行证据，比较实际播放指标 |
| 播放正常但报告缺失或字段不一致 | 逐层核对原生快照、WinRT 映射、App 采集和评测工具 |

工具链变更只处理构建、宿主接入和诊断。选源、转码与直连策略、解码重试、缓冲饥饿和帧节奏的行为修复应独立提交，用[同一组样本复测](qa/playback-core-quality-validation.md#比较候选版本)。
