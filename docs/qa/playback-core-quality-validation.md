# 验证播放质量

[文档首页](../README.md) · [样本与模板](private/README.md) · [报告判读](software-playback-quality-metric-contract.md) · [Xbox 实机](../native-playback-smoke-tests.md)

在仓库根目录打开 PowerShell。日常回归只需第一节。比较播放器改动时再准备样本、生成基线并验证两组报告。复核完整应用行为时使用 App 采集。

## 日常回归

```powershell
.\tools\quality-run\run-playback-core-checks.ps1
```

检查退出状态和失败阶段。此检查覆盖播放相关的 Core 与 Native，范围应为 `playback-core`。若 App 变更检查阻断运行，核对本次计划的 `appDiffGuard.allowedPaths` 和实际改动。涉及宿主、页面或打包时还要运行[完整应用检查](../development-workflow.md)。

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

## 生成正式基线

先[准备私有清单](private/README.md#播放样本)。保持被测提交、样本和运行参数可追溯，使用前一节的新目录。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\quality-run\New-PlaybackCoreTuningBaseline.ps1 `
  -PrivateManifestPath docs\qa\private\emby-reference-manifest.local.json `
  -OutputRoot "$run\baseline"
```

默认流程构建 native-headless helper 和本地样本，再通过 `Invoke-PlaybackQualityManifest.ps1` 执行正式用例。检查本轮选择、实际尝试、未解析、缺失和无效报告数。核对报告的 `attemptId` 与受测源码版本。保留精确执行清单、报告集、汇总和脱敏后的原始输出。

- `local-fault://` 需要本轮启动的故障服务和运行时映射。缺失时重新运行基线或原生测试，不能把占位地址交给播放器。
- source-only、core-probe 和 skip 报告只用于评测工具自测。保存在独立的临时目录，不提交到仓库，也不用于播放比较。

## 采集完整应用的单个场景

需要已注册的 Debug 应用。以下示例验证 HTTP 跳转。每个用例只执行 `executionRequirement.scenario` 声明的动作。暂停恢复、音轨切换和字幕切换分别采集。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Test-NoiraModernPlaybackQuality.ps1 `
  -Configuration Debug -Platform x64 -ManifestPath $public `
  -CaseId 'jellyfin/hdr10-http-timeline-10s'
```

检查这次实际执行的清单和导出的报告。单例运行的计划、执行、导出、校验匹配和分析数量都应为 1。报告可以记录真实的质量失败。缺报告、场景不符或只产生编排错误时，先查采集过程。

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
