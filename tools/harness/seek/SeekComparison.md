# Xbox 与 PC 定位恢复对照

首轮用原生库相同的 Debug 驱动判断长定位是否集中在纯 DV5。第二轮把计时加入独立的原生诊断构建，并在不带探针的 Release 原生库上验收。

手柄合并窗口的历史依据、预滚中注入网络故障的对照方法和结果见[手柄定位与弱网对照](SeekNetwork.md)。

## 复跑

沿用 [Xbox 集成准备](../integration/XboxIntegration.md)，先构建启用 DV5 的包。若要同时跑 PC，在同一 worktree 运行 `Register-Integration.ps1` 注册启用版。把片源清单放到 `.private/integration/comparison.local.json`，不提交路径和媒体。每个片段长于 100 秒，实际只要求开头约 90 秒包含足够的关键帧。使用本地已配置的 Emby 样片或无重编码的独立 MKV。以下仅为配置格式，路径由维护者指定。

```json
[
  {"label":"dv5","path":"<本地 DV5 片段>","deep":62},
  {"label":"hdr10","path":"<本地 HDR10 片段>","deep":62}
]
```

```powershell
$integration = './tools/harness/integration'
$manifest = '.private/integration/comparison.local.json'
& "$integration/Start-XboxEmby.ps1" -Console $env:NOIRA_XBOX -Address $env:NOIRA_PC -Comparison $manifest
```

在另一个终端沿用 [Xbox 集成参数](../integration/XboxIntegration.md) 中的 `$options` 和 `$session`。以下为实机对照示例，修订号必须递增。先构建两版，测试期间暂停构建，避免负载干扰。脚本会在当前会话中按片源记录最后一次正常停止的进度。若停在中途、缺少回执或进度异常，请保留失败证据并新建会话。不要覆盖进度来让测试通过。

```powershell
$dir = '.private/integration'
$items = Get-Content "$dir/comparison.local.json" -Raw | ConvertFrom-Json
& "$integration/New-XboxIntegration.ps1" -Revision 21 -SeekBaseline
& "$integration/New-XboxIntegration.ps1" -Revision 22 -SkipBuild
$runs = @{}
function Invoke-SeekAttempt($rev, $label, $extra) {
    $log = & "$integration/Test-XboxIntegration.ps1" @options -Revision $rev -SeekSample $label @extra
    $log | Out-Host
    $attempt = @($log | Where-Object { $_ -match '^Attempt [a-f0-9]{32}$' })
    if ($attempt.Count -ne 1) { throw 'Missing unique attempt' }
    "fixture-$($attempt[0].Split(' ')[1]).log"
}
try {
    foreach ($item in $items) {
        $runs[$item.label] = @{ reference = Invoke-SeekAttempt 21 $item.label @{ SeekProbe=$true } }
    }
    foreach ($item in $items) {
        $run = $runs[$item.label]
        $run.candidate = Invoke-SeekAttempt 22 $item.label @{ SeekReference="$dir/$($run.reference)" }
    }
    @{device='xbox'; plan="$session/plans.json"; referencePlan="$session/plans.json"; runs=$runs} |
        ConvertTo-Json -Depth 5 | Set-Content "$dir/compare.local.json"
    node "tools/harness/seek/compare-seeks.mjs" "$dir/compare.local.json"
    if ($LASTEXITCODE) { throw 'Failed seek acceptance' }
} finally {
    New-Item -ItemType File -Path "$dir/$session/stop" -Force
}
```

`-SeekBaseline` 使用旧的音频优先、全帧预滚。若要查看优化后的分段计时，另建一版 `-SeekProbe`，测试时同样传入 `-SeekProbe` 并指定完整基线。计时只在这两类原生构建启用，分别使用独立输出目录。普通构建会检查探针文件名不存在。PC 对照使用 `& "$integration/Test-SeekSample.ps1" -SessionFolder $session -SeekSample $item.label -SeekReference $reference`，其中 `$reference` 为同一片源在完整预滚时的原始日志。首次可用 Xbox 全深度记录核对落点，性能对照只使用同平台的基线。复核 PC 时使用 `device='pc'` 和对应平台的两组日志。不同会话请分别指定 `referencePlan` 和 `plan`，包括媒体散列在内的计划必须完全一致。

每次输出 Attempt 编号，日志保存在 `.private/integration/fixture-<编号>.log`。在会话目录下保留 `plans.json` 可供 `node tools/harness/seek/check-seeks.mjs <计划文件> <label> <日志>` 重验。测试完毕后按集成文档清理临时部署和媒体副本。

## 方法和边界

- 测试驱动用 Emby 的真实搜索和详情页选源。每个片段从四个不同关键帧起算，每处测两次，交错先短后长和先长后短。程序通过播放页确认精确目标，跳过手柄连续按键合并等待。原生恢复计时从开始定位到首帧呈现，不能直接等同于按下方向键后用户等待的总时长。
- 目标按帧率、关键帧时间和当前 50 ms 预滚容差计算。用实际预滚计数确认深度。每次要求硬解、首帧误差不超过 100 ms、定位后音视频时钟和呈现帧数继续推进。缓存命中、读取错误或重试、实际深度与目标相差超过两帧都会排除整对，任意一对不完整都不能通过。
- 两端都使用同一组固定文件和目标。Xbox 应用层为 Debug 驱动，原生库为 Release。PC 是 Debug 应用和 Debug 原生库。网络、GPU、设备与编译配置不同，跨设备数据仅作参考。每种格式仅一部片，码率、画面内容、分辨率与音轨均有差异，不能据此推算 Dolby 扩展独立耗时或全片表现。

## 首轮记录

每行每端各四个关键帧、每个位置两个深度。实机每端 48 次，均为硬解、无定位包缓存命中，所有位置的预滚帧数均与计划一致。没有报告读错误或重试。表中为每四次原生恢复耗时的中位数，单位毫秒。最后一行采用 22 帧作为较深目标，不能当作 62 帧读数。

| 样片 | 分辨率 | 预滚深度 | Xbox 短 | Xbox 长 | PC 短 | PC 长 |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| HEVC 纯 DV5 | 3840×1920 | 8 / 62 | 147 | 796 | 81 | 308 |
| HEVC HDR10 | 3828×1604 | 8 / 62 | 121 | 647 | 28 | 213 |
| HEVC SDR | 2880×2160 | 8 / 62 | 290 | 854 | 53 | 226 |
| HEVC DV8 使用 HDR10 基础层 | 3840×2160 | 8 / 62 | 212 | 962 | 109 | 631 |
| H.264 SDR 长 GOP | 1920×800 | 8 / 62 | 93 | 257 | 50 | 169 |
| H.264 SDR 短 GOP | 1920×1080 | 8 / 22 | 41 | 57 | 22 | 36 |

Xbox 四种 HEVC 的 16 对样本中，长预滚全部更慢。62 帧时，四种片源的媒体重定位阶段中位数分别约为 18、17、17、22 ms，预滚阶段分别约为 768、626、840、934 ms。相同关键帧内对照支持优先检查共用的定位预滚路径。预滚阶段同时包含输入读取、解码、等待和首帧呈现，不能直接认定某一项为唯一原因。

[播放图](../../../src/NoiraPlayer.Native/Media/PlaybackGraph.cpp)在 `RenderNextFrame` 中先丢弃未达目标的预滚帧，随后才进入 Dolby 处理。仍可能有 DV 元数据、解码器或首帧转换开销。下一步应按次累计预滚期间的读取等待、解码调用、纹理同步及首帧处理时间，再决定优化点。保留原有首帧误差和音视频恢复验证。

## 第二轮实机归因与验收

[Mux 与 IGN 的播放器对照](https://www.mux.com/files/Mux-data-IGN-case-study.pdf#page=2)给出的定位延迟从 720 降到 520 ms。这是一个公开案例，设备与测量口径不完全相同。参考 [Bitmovin 的指标说明](https://developer.bitmovin.com/playback/docs/analytics-dashboard-metrics-reference)，应区分用户发起操作到恢复播放与内部解码耗时。这里把 **六源 48 次原生恢复均值 ≤520 ms、最近秩 P95 ≤1,000 ms、四种 HEVC 共 16 次长定位中位数 ≤520 ms** 设为本项目的实机目标。P95 和子组上限为项目自定。每种 HEVC 长定位中位数都应改善，各源短、长中位数分别遵守[已有回归容限](../../../docs/playback-buffering.md)，增幅不超过 100 ms 和原值 10% 中的较大者。另核对非预滚丢帧总数没有增加。

### 预滚为什么慢

硬解工作线程已静止时，原逻辑先追音轨到目标并填满 12 个缓冲，再开始向硬解设备提交已排队的视频。跨越长 GOP 时，等待输入数据和等待解码提交会累加。下表为原策略诊断构建与优化诊断构建的分阶段计时。每个数值为同一源 4 个长目标的独立中位数，单位 ms。两版都经过八个精确落点及停止回执校验。

| HEVC | 预滚总计 | 准备音频 | AVIO 读取等待 | 视频提交调用 | 渲染调用 |
| --- | ---: | ---: | ---: | ---: | ---: |
| DV5 | 749 → 260 | 252 → 17 | 236 → 142 | 502 → 87 | 4 → 4 |
| HDR10 | 554 → 230 | 201 → 24 | 182 → 149 | 383 → 46 | 1 → 1 |
| SDR | 879 → 474 | 511 → 113 | 501 → 437 | 435 → 46 | 1 → 1 |
| DV8 基础层 | 963 → 559 | 511 → 54 | 423 → 400 | 514 → 79 | 1 → 1 |

读取等待已经计入音频或视频取包，不能再相加。AVIO 包含传输、缓冲及系统等待，无法独立推算网络 RTT。视频提交为 `avcodec_send_packet` 调用的墙钟时间，包含反压，不能作为 GPU 纯执行时间。渲染列同样是调用耗时。高码率样本仍会受读取速度限制。

1. 第一版只改顺序，在音频时钟暂停、同一解复用器继续缓存音频的情况下，先给 HEVC 设备送数据。落点前、无帧或达到有界的视频工作量后仍按原规则填充音频。HDR10、SDR、DV8 基础层分别从原策略诊断轮 618、1,045、935 ms 降到 451、620、631 ms。此轮没有可用的 DV5 配对，不补数。
2. 第二版在目标前 100 ms 以外，逐包按归一化 PTS 设置 [FFmpeg 的 skip_frame](https://ffmpeg.org/doxygen/8.0/group__lavc__decoding.html)，由 [HEVC 解码器](https://raw.githubusercontent.com/FFmpeg/FFmpeg/n8.0/libavcodec/hevc/hevcdec.c)判断非参考图像。每次发送后立即恢复。关键包、损坏标记、无 PTS 和靠近目标的包保留。62 帧目标通常得到 31–33 帧预滚输出。只在同步硬解 HEVC 定位且回放缓存未命中时启用。启动、正常播放、暂停切字幕、H.264、软件解码、读取超时和按键合并策略沿用旧路径。
3. 旧日志仍须满足完整深度。指定 `-SeekReference` 后，两版的请求和首帧 PTS 必须逐次相同，参考组还必须命中计划的确切帧数，候选硬解必须实际输出预滚帧。仅 HEVC 允许减少预滚输出。保留对音视频推进、重试、读取错误和缓存的原有检查。探针记录另核对目标、帧数、传输证据和预滚总计。可用 `node tools/harness/seek/check-seeks.mjs <计划> <label> <候选日志> <基线日志> --stages=<探针日志>` 复核。

### 两轮 Xbox 对照

首组是最早的无探针基线与无探针候选。第二组先用新加入的全深度探针构建复现问题，再测无探针候选。后一组应用主机与 Web 资源完全一致，探针在首帧计时结束后才写入数据。两组都逐项核对相同文件的散列、目标和首帧。每轮 48 个位置，第二轮是重复测量。

| 单位 ms | 首组基线 | 首组候选 | 复测基线 | 复测候选 |
| --- | ---: | ---: | ---: | ---: |
| 六源均值 | 380 | 231 | 364 | 234 |
| 六源 P95 | 1,061 | 569 | 1,170 | 644 |
| 六源最大 | 1,303 | 919 | 1,268 | 1,073 |
| HEVC 长目标中位数 | 796 | 357 | 769 | 340 |
| DV5 长目标中位数 | 796 | 289 | 769 | 273 |
| HDR10 长目标中位数 | 647 | 233 | 577 | 260 |
| HEVC SDR 长目标中位数 | 854 | 538 | 897 | 648 |
| DV8 基础层长目标中位数 | 962 | 532 | 990 | 518 |
| H.264 长 GOP 深目标中位数 | 257 | 213 | 233 | 243 |
| H.264 短 GOP 深目标中位数 | 57 | 64 | 53 | 55 |

合并两次测量，均值 372 → 233 ms，P95 1,170 → 644 ms，超过 1 秒的定位 8 → 1 次。32 个 HEVC 长定位的中位数 780 → 344 ms，P95 1,268 → 919 ms。所有候选落点均与对应基线一致，最大绝对误差 42.625 ms，均有后续音视频推进，非预滚丢帧共 2 → 0。不要从 H.264 的小幅波动推断策略加速了 H.264。

最慢的候选是 HEVC SDR 的 76.458 秒位置。首帧为 76.416 秒，重定位 16 ms、预滚 1,055 ms，视频每帧解码和取包的中位耗时分别为 20.20 和 19.49 ms。为估算该处数据密度，按 ffprobe 的包时间戳统计从关键帧 73.833 到 76.808 秒的所有流，共约 32.3 MB。这个窗口的包大小不等于网络实际传输字节。另一次带探针的候选在同一位置耗费 644 ms 预滚，其中 AVIO 等待 607 ms。残余波动应优先检查传输与预读。局域网 HTTP 结果不能外推到 Windows HTTPS 读取器、外网、整片、极长 GOP 或异常时间戳。

### PC 与关闭版

PC 同一组 48 次实测均值 160 → 107 ms，P95 581 → 344 ms，最大值 747 → 470 ms，HEVC 长定位中位数 263 → 146 ms。短、长两个深度均符合回归容限。候选共 48 个落点与原版一致，没有额外丢帧。四种 HEVC 长目标中位数分别为 DV5 149、HDR10 82、SDR 108、DV8 基础层 374 ms。

Xbox 默认关闭构建另外拒绝纯 DV5，且没有产生播放采样。对其余五个样本分别使用 `-ExpectDisabled -SeekSample <label> -SeekReference <基线日志>`，40 次定位均值 229 ms，P95 693 ms，最大值 759 ms，全部保留同一落点，预滚之外无丢帧。这条路径独立于 Dolby 扩展。

无效记录包括 Xbox 早期诊断轮缺少退出回执、进度保护拦截、部署版本不唯一，以及 PC 桌面长时间无输入后出现挂起或最后一次定位后未返回。后两种情况下播放时钟可能仍在推进，不能把最后一个 `seek-result` 当作通过依据。实测在活动桌面重新打开独立测试窗口、再用全新会话执行全组后通过。此现象不能证明所有后台退出问题已解决。

完整的 PC 交互另用外部观察器验证。启用和关闭版的片源选择、Web 资源相同，原生 DLL 不同。启用版走 RGB 着色器缩放，播放、恢复和定位后三个窗口均有画面变化及音频输出，预滚外零丢帧。首次按键到定位完成 921 ms，原生恢复 108.6 ms，落点误差 19 ms。关闭版按预期以不支持纯 DV5 结束，没有播放采样。Xbox 的原生计数与该观察结果分开保存。
