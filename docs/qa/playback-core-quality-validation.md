# 验证播放质量

[文档首页](../README.md) · [样本与模板](private/README.md) · [报告判读](software-playback-quality-metric-contract.md) · [显示与同步](playback-test-system.md) · [Xbox 实机](xbox-playback.md)

在仓库根目录打开 PowerShell。整体验收只看[统一 Harness](../../tools/harness/README.md) 的本轮结果。本文后续的 CLI、旧报告比较和 App 专项采集只用于定位，不是另一条验收或自动更新基线的路径。

## 工程依赖

正式播放只在 `NoiraPlayer.Core` 中保留轻量指标接口和快照。字幕状态由后端直接确认。未知时保留请求，确认关闭时清除选轨。开启或关闭采样不影响选轨。

[NoiraPlayer.Quality](../../src/NoiraPlayer.Quality/NoiraPlayer.Quality.csproj) 引用 Core，提供报告分析、场景、比较和开发命令。CLI、Headless、Runner 和测试引用该项目。应用仅在 Debug 引用它。[调试采集](../../src/NoiraPlayer.App/Playback/DebugQualityCapture.cs) 在播放停止前冻结样本，[存储适配器](../../src/NoiraPlayer.App/Playback/DebugQualityOutput.cs) 负责将报告写入应用目录。调试命令和指标对比测试可单独执行。

```sh
dotnet test tests/NoiraPlayer.Core.Tests -c Debug --filter FullyQualifiedName~PlaybackQuality
dotnet test tests/NoiraPlayer.Core.Tests -c Release
```

## 日常回归

```powershell
node tools/harness/run.mjs --plan
node tools/harness/run.mjs
```

关注 `acceptance`、`failed`、`incomplete` 和 `missing`。离线单测用 `--module core`，原生解码与故障矩阵用 `--module native`。需要核对实验改动边界时，`tools/quality-run/run-playback-core-checks.ps1 -Mode Guard -AppDiffBase <ref>` 只比较差异。

定位高码率卡顿时，先按[本地 Emby 实验](local-emby-lab.md)初始化，然后运行 `node tools/harness/run.mjs --emby-lab`。对照文件、静态原流、限速和故障组的交付与出帧时间线。此专项自动登录独立实例，不使用第三方账号。

播放策略改动前后，保留同一套检测器和样片，分别跑 `--module native` 与三轮本地实验。前者含可移植的 MKV 包边界故障回归，后者可分别检查 Windows 和 FFmpeg 读取器。记录真实失败的实验可以用作修复前对照，不得晋升为通过基线。比较长时间的容量和限速策略时，再执行[三档码率和慢速实验](../playback-buffering.md)。保留[以往断流、跳转和静音反例](playback-regressions.md#断流与恢复)。

## 能力归属与退役条件

| 原能力 | 统一后的职责与不能替代的证据 |
| --- | --- |
| PlaybackQuality 原生快照、清单、严格校验 | 作为适配器保留。每轮隔离输出，核对 revision、用例、尝试、打开、解码样本、完成状态；缺文件负例只接受指定错误。合法报告不代表播放成功。 |
| 规格、节奏、字幕、音视频、EOS、网络恢复、跳转 | 复用原生矩阵和故障服务。只证明相应内核场景；不能填充安装包长播、切轨、网络恢复或屏幕输出。UI 卡死、复杂字幕、CPU 分阶段耗时等独有诊断保留，未纳入自动验收的场景不计通过。 |
| 真实 Emby、安装包操作、首帧 | 每个固定槽只播一次。同次采集内核快照、跳转首帧与落点、窗口画面和进程音频。仅直接调用方法的旧包没有页面输入回执，不能证明按键。 |
| 独立视听采集、故障注入 | 编号帧与音调检查连续性和同步，导航失败、冻结、静音、延迟须分别被识别。自然静帧和静音存在歧义，缺失证据不归为正常，也不直接归因于播放器。 |
| 选例、判定和基线 | 功能回归与性能比较独立运行。统一计划和总判定负责签收。历史阈值与 CLI 候选比较仅作诊断，不迁入基线。剔除重复实现前须有正负对照和调用方迁移证明。 |

## 准备样本

[公开清单](playback-quality-reference-manifest.example.json)列出用例及其真实用途。以 `validate-manifest` 输出的 `caseCount`、`categories` 和 `cases` 为准。`quarantine` 用例单独排查，不能用总数推算正式基线的执行数。

在同一 PowerShell 会话中设置工作路径。每次运行新建本地目录，避免覆盖上一轮结果。

```powershell
$cli = 'tools\NoiraPlayer.PlaybackQuality.Cli\NoiraPlayer.PlaybackQuality.Cli.csproj'
$public = 'docs\qa\playback-quality-reference-manifest.example.json'
$run = Join-Path 'docs\qa\private\reports' ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run -ErrorAction Stop | Out-Null
dotnet run --project $cli -- validate-manifest --manifest $public --output "$run\manifest-validation.json"
```

确认 `isValid=true`。结构校验无法确认远端地址可访问。需要检查源文件时，用安装了 ffprobe 的环境执行以下示例。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\quality-run\Test-PublicReferenceMedia.ps1 -CaseId 'jellyfin/hdr10-hevc-main10-4k60-50m' -OutputPath "$run\probe.json"
```

## 原生报告集与历史调优分析

仅用于比较指定报告集。正式性能基线由 `--perf` 单独管理。真实 Emby 片源使用 `--target qa`，原生报告生成器不会读取账号或解析私有播放地址。

```powershell
pwsh -File tools/quality-run/New-PlaybackCoreTuningBaseline.ps1 -NoPrivateManifest -OutputRoot "$run\baseline"
```

默认流程构建 native-headless helper 和本地样本，再通过 `Invoke-PlaybackQualityManifest.ps1` 执行正式用例。检查本轮选择、实际尝试、未解析、缺失和无效报告数。核对报告的 `attemptId` 与受测源码版本。保留精确执行清单、报告集、汇总和脱敏后的原始输出。

- `local-fault://` 需要本轮启动的故障服务和运行时映射。缺失时重新运行基线或原生测试，不能把占位地址交给播放器。
- source-only、core-probe 和 skip 报告只用于评测工具自测。保存在独立的临时目录，不提交到仓库，也不用于播放比较。

## 从 Debug 播放页采集单个场景

需要从播放页开始复现时，使用已注册的本工作树 Debug。普通 Release 的登录、搜索、详情和返回路径仍用 [Harness](../../tools/harness/README.md)。以下使用上一节的公开清单、CLI 和新报告目录。用例只执行它声明的情景。

```powershell
dotnet run --project $cli -- plan-runs --manifest $public --duration 120 --output "$run\plan.json"
pwsh -File tools/quality-run/Write-AppQualityRunCommand.ps1 -RunPlanPath "$run\plan.json" -CaseId 'jellyfin/hdr10-http-timeline-10s' -SummaryPath "$run\command.json"
```

正常启动该 Debug 应用，完成采集后执行下列命令。导出器核对包、指令、采集时间和实际报告，避免沿用旧结果。此过程不会替换安装或强制关闭窗口。

```powershell
pwsh -File tools/quality-run/Export-AppQualityRunReports.ps1 -CommandSummaryPath "$run\command.json" -OutputDirectory "$run\capture" -SummaryPath "$run\export.json"
```


## 校验和分析报告

先设置 `$executed` 为本次实际执行的 manifest 路径，`$reports` 为对应的报告目录。筛选过用例时必须用筛选后的清单。以下命令沿用准备样本时设置的 `$cli` 和 `$run`。

```powershell
dotnet run --project $cli -- validate-report-set --manifest $executed --reports-dir $reports --output "$run\validation.json"
```

核对[校验条件](software-playback-quality-metric-contract.md#报告有效性)。校验通过后再分析质量结果。

```powershell
dotnet run --project $cli -- analyze-report-set --reports-dir $reports --output "$run\analysis.json"
```

## 比较候选版本

基线和候选版本分别执行前面的校验，确认两边使用同一组用例、规则和参数。将两组报告目录分别赋给 `$baseline` 和 `$candidate`。

```powershell
dotnet run --project $cli -- evaluate-candidate --manifest $executed `
  --baseline-dir $baseline --candidate-dir $candidate --match-by run-id `
  --comparisons-dir "$run\comparisons" --output "$run\candidate.json"
```

先读 `activeGate` 和 `blockers`，再核对 `decision`、`risk` 和受影响用例。判断是否可采用时遵循[比较规则](software-playback-quality-metric-contract.md#候选比较)。

只排查 VideoProcessor 的 CPU 提交成本时，可按重复轮次成对追加 `--baseline-dir` 和 `--candidate-dir`。

```powershell
dotnet run --project $cli -- compare-render-phases --manifest $executed `
  --baseline-dir $baseline --candidate-dir $candidate --output "$run\render-phases.json"
```

两侧每个阶段至少需要 30 个有效样本，计数与对应帧数一致。未启用后处理时允许该阶段零样本。检查 `status`、各阶段 P50/P95/P99/Max 和重复方向。`decisionAuthority=none` 表示结果仅供诊断，不能由此推断 GPU 耗时、画质或设备输出。
