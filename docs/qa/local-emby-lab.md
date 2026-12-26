# 本地 Emby 播放实验

[文档首页](../README.md) · [播放验证](playback-core-quality-validation.md) · [统一 Harness](../../tools/harness/README.md)

在 Windows x64 上对比同一段素材从磁盘、Emby、受限链路读取的表现。普通测试和 CI 不会自动下载服务器、扫描影片或要求登录。沿用原生测试构建、Windows AVIO、运行标识、源码指纹和退出码。只走原生播放图和 Emby 静态原流，未覆盖安装包、Web 登录、选源、转码和外部视听采集，不计入整包或 Xbox 验收。

## 选择实验

| 要回答的问题 | 运行入口 | 判定依据 |
| --- | --- | --- |
| 不访问任何个人媒体，能否复现断点问题 | `node tools/harness/run.mjs --module native` | 原有传输测试、18 项原生矩阵和附加场景，新增 `native-matrix.extra.mkv-recovery`。无需 Emby、已安装应用或用户账号 |
| 换成真实服务器，合成样片仍能复现吗 | 下方的 `-Synthetic` 初始化，再跑 `--emby-lab` | Emby 的静态响应与真实 Range 重开，仍使用同一生成器和故障代理 |
| 同一真实片段，两种读取器有何差异 | `-MediaPath` 初始化，再跑 `--emby-lab --lab-reader=both` | 文件、两组不注入的原流和各自的受限链路。核对实测 provider 和真实推进 |
| 新策略能否消除故障并保住正常表现 | 每个版本各跑至少三轮，见下文 | 逐次验证覆盖、对照组、故障命中、恢复、绝对指标和离散度。单次成功不能晋升基线 |

合成样片是 16 秒的 H.264 / AAC MKV，24 fps、约 40 Mbps。生成器通过 ffprobe 定位首个时间戳达到 3.5 秒的视频包。分别在该包的 `pos` 以及 `pos + floor(size / 2)` 截断，另跑文件、原流和同限速对照。使用 8 秒观察窗，不要求播完 16 秒。包位置随编码器和封装变化，不能拷贝其他影片上的数字。原生矩阵要求两种断点都恢复。仍会卡死的版本应当失败，禁止把复现故障指定为通过条件。

## 第一次使用

按[开发流程](../development-workflow.md)准备 VS C++ x64、Windows SDK、原生 NuGet 依赖、Web 依赖和 Node 24。PATH 需要 PowerShell 7、ffmpeg、ffprobe。若构建脚本找不到 VCLibs，设置环境变量 `NOIRAPLAYER_VCRUNTIME140_APP_PATH` 指向 `vcruntime140_app.dll`。阅读 [Emby 条款](https://emby.media/terms)和[隐私政策](https://emby.media/privacy)，同意后在仓库根目录运行以下命令。将占位符替换成自己有权使用的文件或目录。

```powershell
pwsh -NoProfile -File tools/harness/Initialize-EmbyLab.ps1 -MediaPath "<本地文件或目录>" -AcceptEmbyTerms
node tools/harness/run.mjs --emby-lab
```

没有本地片源时，改用 `pwsh -NoProfile -File tools/harness/Initialize-EmbyLab.ps1 -Synthetic -AcceptEmbyTerms`。两种方式都建立独立的本机测试账号。每次初始化会切换活动片段，保留按哈希命名的样片和配置。用初始化时打印的 `--lab-sample=<SHA256>` 可单次选用已存的配置，不改变活动样片。换片时不会把旧版的字节断点套用到新封装。正常编辑使用活动配置，固定对照时保留相应的配置快照。

- 初始化下载并校验 [Emby Server Windows x64 4.10.3.0 便携包](https://github.com/MediaBrowser/Emby.Releases/releases/tag/4.10.3.0)，优先用 7-Zip，回退到系统 tar。也可用 `-Archive "<本地 .7z>"` 离线提供相同的包。程序缓存在 `%LOCALAPPDATA%\NoiraEmbyLab`，没有注册服务。首次可用 `-Port` 指定空闲端口，默认 18896。一次只跑一个实验。
- 目录模式从 MKV、MP4、M2TS、MOV 中选体积最大的 12 个，再按 ffprobe 平均码率选片。也可指定文件。默认 `-StartSeconds 300 -DurationSeconds 20`，可观察 8–3600 秒。取首条视频和首条音频，无重编码封装成 MKV，额外留 12 秒，起点受关键帧限制。源文件不改动。原片容器索引、多音轨、字幕和完整长播不在本实验范围内。
- 每个工作树独立使用 Git 忽略的 `.private/emby/`，含本地配置、DPAPI 保护的随机密码、服务数据、日志和 `media/` 内按 SHA-256 命名的样片。重新初始化会切换样片，保留网络配置和旧样片。不要共享或跨机器复制这些文件。新机器重新运行初始化即可。
- 启动专用实例，核对监听进程后自动登录，结束时关闭。播放器只收到临时回环地址，不读取应用账号、远程槽位或上报观看进度。Emby 可能监听通配地址，配置禁用远程访问和 UPnP，限定本地子网为回环。Windows 防火墙若提示访问网络请拒绝，实验无需入站放行。Emby 自身可能访问更新服务。

## 配置与重放

编辑 `.private/emby/lab.local.json` 的 `profiles` 数组。以下是可组合的例子。首轮先跑 `file` 和 `clean`，随后按数组顺序播放。多轮时每轮将起始用例轮换一位。每次均为独立原生进程，串行执行，共用本轮构建和本地服务器。

```json
[
  {"name":"paced","mbps":60,"latencyMs":30},
  {"name":"dip","mbps":60,"latencyMs":30,"events":[{"atMs":3000,"mbps":8},{"atMs":9000,"mbps":60}]},
  {"name":"jitter","mbps":60,"latencyMs":30,"expect":"continuous","events":[{"atMs":3000,"pauseMs":250},{"atMs":3800,"pauseMs":500}]},
  {"name":"blackout","mbps":60,"latencyMs":30,"events":[{"atMs":3000,"pauseMs":4500}]},
  {"name":"disconnect","mbps":60,"latencyMs":30,"events":[{"atMs":3000,"disconnect":true}]},
  {"name":"byte-cut","mbps":60,"latencyMs":30,"events":[{"atByte":16777216,"disconnect":true}]}
]
```

`mbps` 是十进制响应体速率上限，`latencyMs` 是每次请求附加等待。事件从首个 Range 请求计时，重连不重置。定时事件在响应头发出后独立计时，客户端暂时不读也会触发。分开记录生效时刻和实际恢复写入时刻。没有后续写入无法确认恢复。事件按时间升序、不可重叠。`atByte` 单独使用，填上前次报告的 `offset`，在该绝对偏移前截断。背压、缓存、定时器和机器负载会影响实测结果。上限不能代替实测吞吐。HTTP 层模拟无法推导 TCP 丢包率、乱序、DNS 或 TLS 行为。

无故障的配置默认要求 `continuous`，最长已完成帧间隔不超过 160 ms，丢帧不超过 2，音频和视频进度与观察时长的差均不超过 1 秒。事件组默认 `recover`，故障发生后必须再次供数且音视频继续推进，末段也要有推进。对库存本应覆盖的短抖动显式设置 `continuous`。持续低于媒体速率的场景可显式设为 `recover`，另检查进度损失和卡顿。选择高码率片段时，按实测内容配置足够快的对照带宽；不能因对照失败降低阈值。

## 长播和连续故障

建议先用同一段真实片源复现，再跑长播。样片需覆盖观察时间，初始化时还需额外保留 12 秒。高码率片段占用较大，60 Mbps 的 10 分钟样片约需 4.5 GB。初始化只需做一次。

```powershell
pwsh -NoProfile -File tools/harness/Initialize-EmbyLab.ps1 -MediaPath "<本地文件或目录>" -DurationSeconds 600 -AcceptEmbyTerms
node tools/harness/run.mjs --emby-lab --lab-profile=burst --lab-seconds=30
node tools/harness/run.mjs --emby-lab --lab-profile=soak --lab-seconds=600
```

两种预设均依次运行文件、Emby 原流、固定 78 Mbps 与每请求 140 ms 延迟、叠加故障四组。单轮分别约需 2 分钟、40 分钟，另计构建、启动和文件校验。只有按名称指定才会启用内置预设。本地同名配置优先。

- `burst` 至少 30 秒，模拟起播不久短暂停供、断开、降速至 8 Mbps、停供 5.5 秒、恢复带宽和再次断开。
- `soak` 至少 600 秒，含 24 个事件，其中 8 次断开，最长停供 8 秒。超过 600 秒的部分维持末次带宽，便于观察后续表现。更长的故障序列可在本地配置，单组最多 64 个事件。
- 以实际写入时间核对是否命中。时间偏差超过 150 ms 或缺少事件时标记为未验证。每次恢复供数后，检查到下个事件前、最长 24 秒内，渲染帧数和音视频时钟能否一起推进。相邻故障之间供数不足 1 秒时合并观察，仍分别校验每个事件的传输。有效采样跨度不足 500 ms 时无法确认恢复。
- 时间线区分恢复通过和连续性达标。推进时间含采样等待，可能来自库存，不能当作肉眼卡顿时间。最长观测停滞只累计 500 ms 内相邻采样中帧数、音频或视频未推进的时间。更长的采样空档单列，结合最大帧间隔、进度损失与尾部停滞判断。
- 进程私有内存与工作集按快照采样，区别于读取器预读量和整机显存。至少 90 秒且首尾窗口各有 60 个样本时，报告末 30 秒与第 30–60 秒的私有内存中位数差。单轮结果用于诊断，不能据此判断泄漏或版本改善。

### 连续断开与降速的单轮诊断

在 Windows 原生无界面播放器上，选取同一段 2880 × 2160、24 fps 的 HEVC 影片，观察 600 秒。首轮从 78 Mbps 和每请求 140 ms 开始，复用 `soak` 的 24 项事件。长测每组只跑一次故障场景，另有短时文件、原流和限速对照。Windows 无界面进程未取得应用配额，按策略退回 32 MiB。模拟预算组用相同新版程序，允许现有自适应策略增长到 128 MiB。

| 组别 | 实际播放进度 | 丢帧 | 最大帧间隔 | 私有内存峰值 | 断开恢复 | 最大注入偏差 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 原版 32 MiB | 591.46 s | 389 | 4802 ms | 266 MiB | 8/8 | 129 ms |
| 提前填充 32 MiB，旧计时 | 593.54 s | 294 | 6893 ms | 268 MiB | 8/8 | 333 ms，未验证 |
| 提前填充 32 MiB，独立计时 | 592.92 s | 330 | 6912 ms | 365 MiB | 8/8 | 16 ms |
| 提前填充，模拟 128 MiB，独立计时 | 600.00 s | 0 | 57 ms | 362 MiB | 8/8 | 16 ms |

第 62 秒首次断开，原版提前请求续传后等旧字节用尽才持续读新响应。到第 84 秒累计丢了 128 帧。独立计时的提前填充组同期未丢帧，但随后带宽降到 8 Mbps，32 MiB 仍会耗尽。较少的总丢帧不能抵消更长的单次停顿。前两组按写入时机触发故障，第二组在第 233 秒延迟触发一次断开。后两组改用相同的独立计时和同一份新版程序。模拟预算组在第 327 秒断开后约 20 秒才再次收到代理写入，画面仍连续。单轮观察不证明 Xbox 可安全提高上限。后续的 [Series X 实机预读对照](xbox-read-ahead.md) 单独报告设备预算、续传与帧间隔。

**待排查的非网络因素。** 独立计时的 32 MiB 组在第 423–425 秒私有内存从 254 MiB 跳至 356 MiB，直到末尾仍保持较高水位。同期累计丢帧从 292 升到 323，读取等待仅增加约 1 ms，快照曾等待 960 ms。预读块上限未变，其他组没有复现同等跳升。需要另取线程和分配记录才能归因，不能据此判定泄漏或把变化解释成预读成本。

复核时固定同一片段和计时器，在同一个模拟预算下分别运行 `--lab-policy=fixed` 与 `--lab-policy=adaptive`，附加 `--lab-budget=simulated --lab-profile=soak --lab-seconds=600 --lab-repeat=3`。再核对 Xbox 整包在高码率、HDR、字幕、连续定位和内存压力下的表现。

## 比较候选版本

以下以合成样片为例，在两个版本各运行一次。定位自己的片段时将 `packet-start` 换成本地配置中的名称。指定单个故障时，保留文件、原流及配置中同带宽、同延迟且无事件的用例。去掉 `--lab-profile` 可跑全矩阵。

```powershell
node tools/harness/run.mjs --emby-lab --lab-reader=both --lab-profile=packet-start --lab-seconds=8 --lab-repeat=3
node tools/harness/emby-compare.mjs <参考run> <候选run>
```

- `--lab-reader=windows` 为默认的 Windows 回环测试入口。`ffmpeg` 走普通 HTTP 的 instrumented FFmpeg AVIO。`both` 在相同链路条件下分别执行。仅 Windows 路径要求强 ETag 和 If-Range。允许回读尚未消费的重叠部分，要求实际送过断点，不允许跳过缺口。两条路径的缓存和断点处理不同，即使按字节匹配也不能保证断开时库存相等。
- `--lab-repeat` 取 1–9。可用 `--lab-seconds` 缩短窗口，但不能超出原配置或把事件排到窗口之外。原生启动失败、缺少采样、超时、未命中事件或连续性对照失败的实验均不用于策略对比。
- Windows 试验可指定 `--lab-policy=adaptive`（默认）、`capacity` 或 `fixed`，分别沿用自适应、仅容量和 32 MiB 上限。默认 `--lab-budget=host`。改用 `simulated` 时沿用[预读实验的模拟预算](../playback-buffering.md)，结果与主机预算分开。记录的 budget 是注入前读数。FFmpeg 路径不采用这些预读策略。
- `lab-manifest.json` 在播放前固定运行、源码、工具、样片、机器摘要和每个尝试。读取报告时复核文件摘要、尝试归属、轮次、数量和判定。比较要求同机、同服务器版本、同样片、同窗口、同预算和同一用例顺序，至少三轮且不能重复使用尝试。可在固定策略下比较源码，或在同一源码下比较预读策略。工具不能保证其他系统负载、驱动、缓存或源码变更也受控。
- `statistics.json` 保存中位数、最差值、极差及逐次原因。`compare-<参考run>.json` 的 delta 为候选减参考。故障稳定失败后全部恢复可标记 recovered。参考波动、单次大幅劣化需要复测。稳定参考下，至少两次最大间隔增加 40 ms 或丢帧增加 1 帧会报回归。仍有播放失败则保留失败。首帧、音画偏差、等待、库存和进度需结合全表核对。此工具不更新应用基线。

## 看报告

用 `node tools/harness/run.mjs --emby-lab --plan` 预览。实跑后从输出取 `run`。

校验完整的实验会自动生成 `timeline.html`，包含真实播放失败的轮次也可查看。用 `node tools/harness/emby-report.mjs <run>` 可重新校验并绘制。打开后切换场景查看交付量、帧率、音频时钟和 Windows 预读库存。间隔超过 500 ms 的快照不插值。旧版没有清单的报告不能用于新对比。也可以在 PowerShell 查看汇总。

```powershell
$r = Get-Content "artifacts/harness/<run>.json" -Raw | ConvertFrom-Json
$lab = $r.checks | Where-Object case -eq 'emby-lab'
$lab.attempts | Format-Table round,reader,name,status,reason,videoMs,frames,drops,maxGapMs,tailFreezeMs,readWaitMs,retries,recoveries
```

`artifacts/harness/<run>/<attempt>.json` 保存样片摘要、请求偏移、If-Range 有无、206、每 250 ms 写入量和实际故障时间。`trace` 以首请求为零点，`playback.samples` 从播放图打开后开始，`ms + openMs` 近似对齐到同一时间轴。采样间隔约 250 ms，时钟对齐受调度影响。`videoTicks` 和 `audioTicks` 每毫秒 10000 ticks。代理写入量包含系统缓存，不能直接视为解码器已消费字节数。

1. `file` 也卡，先检查片源、解码、音频设备和机器负载。`file` 正常、`clean` 异常时，进一步排查 Emby、代理和 Windows 读取路径。
2. 用相同限速和延迟的 `paced` 对照故障组。交付中断后音频缓冲耗尽、帧数停滞，恢复供数后又很快推进，符合供数不足。206 已恢复、音视频仍不动，优先复查重连、解复用和播放恢复逻辑。检查 `playback.samples` 的 `demuxBytes` 和 `snapshotWaitMs`。快照与图共用锁，采样等待不能算成实际吞吐或精确静帧时长。`playback.buffers` 在预读生产端有数据时采样，缺失时不能假定库存为零。
3. 最大帧间隔只计已完成的帧间隔。卡到结尾时查看 `tailFreezeMs` 和最后几秒的帧数、音频时钟。`readWaitMs` 是读取等待累计值，不能当成用户看到的卡顿时长。
4. 退出 0 表示诊断条件满足，故障组允许出现卡顿，要求故障命中且播放恢复。1 表示执行或播放失败。2 表示未验证，例如缺少配置、事件偏离目标超过 150 ms、未触发或恢复观察期不足。异常用例不会晋升为基线。只发布脱敏汇总。

## 历史回归不能省略的部分

| 已观察到的误判或退化 | 后续修改仍须核对 |
| --- | --- |
| 服务端能写入大量数据，客户端未必已消费 | 保持背压。区分代理累计写入、实际未消费库存、解复用字节和呈现帧。保留 40 Mbps 停发 3.8 秒测试 |
| 持续慢速时音频仍在补充，视频长期失去调度机会 | 保留 0.7 倍供给和独立音视频时钟。查看 [120 秒慢速与三档容量实验](../playback-buffering.md)，低供给和彻底停发分开判断 |
| 一次定位或取消后，旧请求可能继续返回或使用了失效句柄 | 沿用 `--module native` 的停发中定位、停止、永久超时、连续定位、版本切换与证书拒绝测试。不能通过放宽超时或跳过版本检查消除失败 |
| 结束前的长冻结没有下一帧，普通帧间隔统计看不到它 | 查询末段推进和尾部停滞。正常片尾仍需原生 EOS 观察，片段定时结束不能证明 EOS |
| 静音、静帧、预打开失败以及没有进入内核的编排错误被混为一谈 | [历史反例](playback-regressions.md#断流与恢复)和[证据契约](software-playback-quality-metric-contract.md)分别保留。声音时钟不代表真实可听，呈现计数不证明屏幕有变化。应用层仍须独立采集 |
| 设备预算、影片或断点随测试改变 | 核对实测来源、固定哈希和实际事件。沿用[桌面对比和实机边界](playback-regressions.md#三档码率对照)，模拟预算不能授权提高 Xbox 内存上限 |

## 优化前复现记录

Windows x64，基于 `91868dd` 的测试工作树，正式播放策略未修改。使用真实本地 Emby 和一个 24 fps 的 H.264 / DTS MKV 片段，平均约 43 Mbps。选择同一绝对字节，处于一个视频包起始位置附近。主机预算，60 Mbps 上限，每请求附加 30 ms，观察 8 秒。按轮次轮换顺序，共 21 次独立播放。片源、偏移和实验标识保存在本地。

| 组别 | 完成推进 | 观察结果 |
| --- | --- | --- |
| 文件、Windows 原流及限速、FFmpeg 原流及限速 | 15/15 | 每次 193 帧，视频推进至 8 秒 |
| Windows 读取器固定断点 | 0/3 | 三次均停在 85 帧，视频 3.583 秒，音频 3.460 秒。一次读取重试，零恢复，进程正常退出 |
| FFmpeg 读取器相同断点 | 3/3 | 每次 193 帧，视频推进至 8 秒。最长帧间隔的中位数约 86 ms |

Windows 读取器三次均携带 If-Range 续传，服务端返回 206 并写入后续字节。已完成帧间隔最大值约 122 ms，丢帧为零，尾部仍停滞约 4.4 秒。两条路径的连接重开、预读和解复用状态都可能影响结果。已复现的差异仅限这些条件，不能推出所有卡顿的原因，也不能据此取消校验或改变内存上限。

**合成对照。** 相同生成器分别接入回环 Range 服务和本地 Emby。此次样片在视频包中间断开后继续播放，在包起点断开后停在第 84 帧。后续改动需要同时恢复包起点、保住包中间恢复和连续性对照，再验证历史用例。此记录是失败对照，不是允许退化的阈值。

**旧矩阵复核。** 同一工作树上，传输测试、18 份原生报告的身份与逐项结果、原有的停发、突发、慢速与多声道附加测试均通过。原有 Windows 三次断连用例记录三次重试、一次恢复。新增的 MKV 回归单独失败，统一入口因此退出 1。后续修复不能以原有用例全绿替代新用例。

**设备边界。** 上述实测是 Windows 原生无界面播放和 HTTP 故障注入。没有测试 Xbox 实机、真实手柄、物理显示和扬声器，未验证生产 HTTPS 网络或完整应用的播放流程。
