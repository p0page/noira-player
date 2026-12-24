# 普通片源定位后的弱网播放

2026-12-23，在 3031f50 的独立工作树上验证。变更位于公共播放管线，普通 HEVC 是本轮唯一的 Xbox 片源。默认关闭 DV5 的 Release 原生构建也通过。记录时工作树尚未合入主线。合并后可按[归档说明](../archive/README.md)复跑。读取器的生产入口仍是 HTTPS。普通 HTTP 使用 FFmpeg，不会获得 Windows 读取器的缓存收益。

## 实机对照

基线为[上一轮 C 组](README.md)，已经包含并行开发的弱网恢复、预滚优化、避免无效回跳、已读库存复用和提前续读。61 和 63 为对照包。70 为最终包，加入进程最多 96 MiB 的近期定位缓存、首帧之前有上限的预读和慢速定位后的短暂补缓冲。内存保护、等待边界和版本验证见[实现说明](../../../../docs/playback-buffering.md)。[本轮原始指标汇总](../archive/current-results.csv)包含各次冷启动和未达标数据。

真实 Xbox、独立 Emby、真实 MKV 片段，HEVC SDR 2880×2160、24 fps，报告总码率约 58.7 Mbit/s，硬解。相同片段和定位计划，首个目标 12 秒，实际首帧 11.958 秒。实机网络损伤由独立测试包模拟，专用端口的 HTTP 请求走 Windows 读取器。速率为应用层交付上限，延迟为每次请求的最短时间。未模拟公网 TLS、无线丢包或现场物理手柄输入。

| 场景 | 指标 | C 组 | 最终版 |
| --- | --- | ---: | ---: |
| 48 Mbps，140 ms，首跳后观察 8 秒，共 8 跳 | 首跳 / 中位 ms | 6756 / 2690 | 10774 / 4406.5 |
| 同上 | 额外丢帧 / 最长呈现间隔 ms | 156 / 1430.9 | 0 / 125.8 |
| 48 Mbps，140 ms，首跳后观察 30 秒，共 2 跳 | 首跳 ms / 首观察窗视频推进秒数 | 6736 / 20.917 | 10764 / 23.375 |
| 同上 | 额外丢帧 / 最长呈现间隔 ms | 354 / 1605.9 | 4 / 468.1 |
| 105 Mbps，180 ms，断流，24 跳 | 中位 / P95 ms | 1338.5 / 3497 | 437.5 / 2902 |
| 同上 | 首跳 ms / 最长呈现间隔 ms / 额外丢帧 | 2138 / 51.8 / 0 | 2202 / 110.5 / 0 |
| 240 Mbps，140 ms，断流，100 跳 | 中位 / P95 ms | 678.5 / 1586 | 345 / 1026 |
| 同上 | 最长呈现间隔 ms / 额外丢帧 | 53.1 / 0 | 112.7 / 0 |

70 版 6 次冷启动，150 次显式定位与 6 次按键合并均完成，5 轮在连续性观察线内。无注入首跳 517 ms，最大间隔 90.5 ms。预滚暂停 500 ms 时首跳 1490 ms，最大间隔 80.2 ms。两者均无额外丢帧。历史 C 组相应首跳为 591 和 1487 ms，见上一轮数据。这两项引用历史结果，未重跑相同基线。

定位恢复以原生调用到实际首帧计，包含额外预读。首观察窗自首帧起算，丢帧和最大间隔覆盖整轮含最后的合并操作。预滚丢弃已扣除。每轮在应用页面注入右、右、左三个按键，核对合并成一次净前进 10 秒的定位，最后一键后的合并等待单独计算。逐次显式定位均等待完成，不覆盖在途立即替换。每个条件的结果是单次实测，不用峰值差异推断所有设备。

- **限速有代价。** 8 跳中后两次回到已访问的范围分别用 173、177 ms，但首次定位多等约 4 秒。长测 30 秒内视频只推进 23.375 秒，仍有可见停顿。不能把减少丢帧解读成持续实时播放，或把首帧前增加的等待算成节省时间。在供给长期低于片段需求时，有限缓存只能延后耗尽。项目的连续性观察线为最大间隔 ≤160 ms 且额外丢帧 ≤2，长测仍未通过。
- **重复定位收益集中在命中时。** 105 Mbps 下 24 跳累计复用 292.6 MiB，19 次命中，未启动慢速预读。首跳略慢，最大间隔也增加。两组都只在 64,000,000 字节处断流一次，精确续读一次，定位与恢复没有额外请求。
- **方案取舍。** 62 每次慢速定位都等完整预读，8 跳中位 5805.5 ms。改成连续浏览缩短等待。68 只在落地时预读，长测推进 24.417 秒，但仍丢 259 帧，最大间隔 1605.9 ms。66 允许非定位场景也主动短暂停住时钟，在 PC 的 70% 带宽 H.264 上增加了丢帧。70 只在该次响应已确认慢速定位且后续确实丢帧时启用，并在释放锁后复核定位代次。

## 内存与耗时

100 次定位从首条 seek-start 到最后一条 seek-result 共 130.25 → 94.13 秒，含固定观察窗。两组应用请求均为 104 次，提前续读各一次。新版本命中 95 次，累计复用约 1442.5 MiB。这是跨请求重复读取的总量。history_at_hit_peak_MiB 只在命中时记录进程历史分配，不能当作全程内存峰值。

| 百次定位 | C 组 | 最终版 |
| --- | ---: | ---: |
| 应用采样峰值 / 上限 MiB | 1065.6 / 3328 | 1071.4 / 3328 |
| 第 41–60 次的应用内存中位 MiB | 931.0 | 1017.5 |
| 第 81–100 次的应用内存中位 MiB | 929.9 | 1020.7 |
| 门户私有工作集峰值 MiB | 137.9 | 223.9 |
| 门户总工作集峰值 MiB | 232.3 | 485.2 |
| 单响应预读分配峰值 MiB | 32 | 32 |

最终版总工作集最大样本在开跑后 1.876 秒，当时私有工作集 28.3 MiB，第二大总工作集样本为 318.6 MiB，返回时最后一次采样为 132.7 MiB，私有 37.7 MiB。启动尖峰的具体组成未确认。应用采样、私有工作集与总工作集口径不同，不能相加。反复定位后占用高于基线，未看到随跳数持续大幅上升。不能排除采样间峰值、整片泄漏或低配主机的压力。

## PC 模拟与回归

Windows 电脑使用原生无界面播放器，4 秒 timeline 驱动，首帧后约 2 秒观察。单文件回环 Range 服务，应用层限速，140 ms 请求下限。按顺序交替新旧版本。[分项数据](../archive/pc-results.jsonl)由 [compare-local.mjs](compare-local.mjs) 输出，使用既有 seek-network 校验落点、时钟、Range、故障注入位置和连续性。

- 48 Mbps 对照额外丢 6 帧，最长间隔 279 ms，连续性未过。最终版为 0 帧、48 ms，恢复从 7.14 秒增加到 11.06 秒。对照失败保留，整套对照因此返回非零。
- 240 Mbps 时，先后停 250 和 500 ms、临时降到 8 Mbps 传输 1 MiB、停供 4.5 秒，两版均落到同一帧，额外丢帧为零。FFmpeg HTTP 控制两轮恢复 1.87 秒左右。一次与编译并发的独立 FFmpeg 试跑曾达 3.70 秒，交替重跑未复现。
- 另跑 H.264 70% 供给，66 版两次均丢 9 帧，最长间隔 333–381 ms。限定保护范围后两次均丢 5 帧、最长间隔 95–96 ms，对照均丢 5 帧、92 ms。3.8 秒突发停供回归通过。
- 原生传输测试覆盖跨多个流的容量上限、按最近访问淘汰、字节拼接、版本或偏移不匹配、模拟资源压力、证书拒绝、读取消和 100 次定位。另用真实片段验证 8 种交接，包括禁用恢复和续读时版本变化。没有在 Xbox 上强制制造系统级内存压力。

## 复现

沿用[实机准备与本地凭据](README.md#复现)。保持对照工作树与此工作树同一 HEAD，对照需有并行恢复实现。片源、机器地址与凭据只在本机配置。更换片段要重新标定目标、预滚深度与断点。下面的数字只适用于本次片段。

```powershell
$lab = 'tools/experiments/dv5'
& "$lab/xbox-read/New-XboxReadTrial.ps1" -RecoveryRoot $recoveryRoot -BaseRevision $base -Revision $first -Current
# 使用构建输出的 $trial，启动独立 Emby 并等到 Ready for console，按 README 设置 $common。
$runner = "$trial/build/tools/experiments/dv5/Test-XboxIntegration.ps1"
$sample = @{SeekSample='hevc-sdr';FirstTarget=120000000}
foreach ($revision in $first,($first+1)) {
    & $runner @common @sample -Revision $revision -Rate 48 -Count 2
    & $runner @common @sample -Revision $revision -Rate 48
    & $runner @common @sample -Revision $revision -Rate 105 -Latency 180 -Cut 64000000 -Count 24
    & $runner @common @sample -Revision $revision -Cut 64000000 -Count 100
    & $runner @common @sample -Revision $revision -Cut 49000000 -Pause 500
    & $runner @common @sample -Revision $revision -Rate 0 -Latency 0
}
$plans = ".private/dv5/integration/$sessionFolder/plans.json"
$runs = (Get-ChildItem $trial -Directory -Filter 'run-*').FullName
node "$lab/xbox-read/summarize.mjs" $plans @runs
node "$lab/check-xbox-read.mjs" $plans @runs --require-continuity
```

汇总器复核相同定位计划的实际首帧，P95 用最近秩，偶数个样本的中位取中间两项均值。严格开关会因长测超线返回非零。服务单次开放 25 分钟，可分批重建，会话之间核对计划哈希。结束后按 README 停服和移除独立包。

PC 依照[原生辅助程序构建说明](../SeekReadAhead.md)将 prepare-seek-read.mjs 的模式换成 current。将两份 exe 路径、片段路径填入本地 JSON 的 reference、candidate、file，另设 target=120000000、depth=91、cut=49000000、slow=48、rate=240、latencyMs=140。运行以下命令。测试服务仅监听 IPv4 回环。

```powershell
node "$lab/xbox-read/compare-local.mjs" "$recoveryRoot/tools/harness" $localConfig
& ./tools/quality-run/run-http-media-input-test.ps1
```
