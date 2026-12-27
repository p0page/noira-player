# 同一台 Xbox 上的音画同步，Kodi 和 Noira 有哪些差别

[音画同步与手动调整](xbox-av-sync.md) · [Xbox 播放验收](xbox-playback.md) · [4K HDR 开播停顿](xbox-hdr-startup.md) · [Xbox 显示队列实测](xbox-av-queue-study.md)

**后续进展。** 下文对照的是修改前的 Noira。现在 HDR 优先保持输出时序，设备请求的队列上限为 1。[实机与 PC 验证](presentation-timing.md)补上了按帧配对的显示反馈和音频引擎估计，未引入自动延迟补偿。

## 结论

**最值得查的是播放器选了什么输出模式，以及一帧排到什么时候才显示。** 这次的反馈来自同一台 Xbox、同一台电视和同一套回传音响。观看者平时用 Kodi 播放 HDR 无需手调，Noira 的一段 4K HDR 在电视补偿归零、应用内声音延后 100 ms 时主观更好。即使接线相同，两个播放器也可能给电视不同的刷新率、色彩模式和音频格式。

- 研究基线中的 Noira 会在申请 HDR 时一起选刷新率。Kodi 21.3 的 Xbox HDR 切换保留当前刷新率，帧率匹配另有开关。Kodi 还会根据预计的显示时刻提前选帧，限制 DXGI 排队深度，分开记录音频队列和输出延迟。
- 没有同一台 Xbox 上 Kodi 和 Noira 的配对录制，未确认所用 Kodi 版本、设置、两次实际 HDMI 刷新率和音频格式。也没有电视发光和音响出声的绝对时间。不能把 100 ms 分配给某个部件，或推为其他片源的默认值。
- 本地 112 轮隔离实验中，仅改变 HDR 标记和渲染路径或增加填充数据，均未复现固定 100 ms。模拟提交节奏改变后，音频时钟与视频时间戳的读数会明显变化。保留手动设置处理软件测不到的差异。这次研究没有启用自动估算，没有改变正式播放器。

研究基线为 Noira `06034a40`。对照 [Kodi 21.3 Omega](https://kodi.tv/article/kodi-21-3-omega-release/) 与 [Kodi 22.0 RC2 Piers](https://kodi.tv/article/kodi-22-piers-rc-2/) 的 Windows Store / Xbox 分支。下文区分发行版默认值、运行时选择和实际观测。

## 这次 Xbox 记录能说明什么

1.0.0.32 的一次 HEVC 3840×1744、23.976 fps 播放报告 Dolby Vision Profile 8，兼容 ID 1，含 HDR10 基层。播放器报告 10 位交换链、PQ、BT.2020。这里确认的是应用的 HDR10 路径。片源的 DV 标记不代表电视进入了杜比视界。[显示日志字段](../../src/NoiraPlayer.App/Views/PlaybackPage.Diagnostics.cs#L78-L82)没有实际 HDMI 刷新率，23.976 是片源帧率。

只分析最后连续应用 **声音延后 100 ms** 的 455 个播放样本，覆盖 245.998 秒。原始记录在退出播放后以系统挂起结束，整次启动不满足正式验收条件。下列数字来自挂起前连续、结构有效的事件，供诊断使用。

| 量 | 结果 |
| --- | --- |
| 音频处理时钟减最近一次提交的视频 PTS | 中位 −55 ms，P05 到 P95 为 −60 到 −50 ms |
| 同一读数加上已生效的 100 ms | 中位 +45 ms，P05 到 P95 为 +40 到 +50 ms |
| 按样本数等分三段的原始读数中位数 | −55、−55、−55 ms |
| 新增非定位丢帧、音频断供、软件解码帧 | 均为 0。非定位丢帧累计值首尾均为 10 |
| 相邻采样 | 454 个间隔中 450 个跨 13 帧，4 个跨 12 帧。间隔中位数 542 ms |

一帧约 41.71 ms，13 帧约 542.2 ms。日志反复在相近的帧相位取值，窗口内很稳定。它能排查持续漂移，但不能给出一个无偏的屏幕时刻。**不能由此推导还须再延后 45 ms。**

作为参照，1.0.0.28 有一段 3840×1636 的 PQ 播放，去掉最初 3 个样本后还剩 41 个，中位 +119 ms 但没有新增丢帧。只验画面是否前进、是否丢帧，容易漏掉这种情况。[现行回归规则](xbox-av-sync.md#怎样验证)另查持续同向偏差。它仍不测量外部口型。

历史对照选取 1.0.0.29 每次打开后最长的连续播放段，每段去掉最初 3 个样本，只保留至少 20 个样本、相邻不超过 1 秒且双时钟和视频帧数均前进的段。下面按相同规格归组，列出每次的样本数和原始中位数。没有跨文件平均，也没有把暂停、停住或跳转算入。

| 输出与画面尺寸，均为 23.976 fps | 各次样本数 | 各次内部偏差中位数 |
| --- | ---: | ---: |
| PQ / DV5，3840×2160 | 145 | +30 ms |
| PQ / DV8，3840×1636 | 179、26、162 | +13 ms、+4 ms、+8 ms |
| SDR，1920×874 | 252 | +11 ms |
| PQ / DV8，3840×1744 | 45、78 | +40 ms、+46.5 ms |
| SDR，1920×816 | 170 | +12 ms |

同为 PQ 的几次打开也有明显差别。相同规格不保证相同片段、音轨、码率、电视模式或起始相位。两次 3840×1744 对照与手动延后约 100 ms 的方向、量级相容，只作交叉检查。

## 先分清三个时刻

记 `A` 为从音频样本读出的媒体时间，`V` 为该帧的时间戳，`D` 为已生效的声音延后量。稳定播放时使用 `R = A − V + D` 比较相对于当前目标的差距。正值表示在**该观测点**音频处理时间超出目标。必须标明在何时读取 A、对应哪一帧。

1. **决定是否送帧**。[播放图](../../src/NoiraPlayer.Native/Media/PlaybackGraph.cpp#L1340-L1407)比较 `V` 和 `A + D`，决定等待、跳过过晚帧或追一帧。[等待边界](../../src/NoiraPlayer.Native/Media/FramePacing.h#L11-L51)含 10 ms 容差与 3 ms 渲染提前量。它决定何时结束等待，并不估计电视延迟。
2. **提交完成**。还有解码同步、色彩处理、绘制和 [Present](../../src/NoiraPlayer.Native/Media/PlaybackGraph.cpp#L1424-L1459)。这段时间里音频继续走。成功返回也没有给出这帧在电视上的亮起时间。
3. **外层取样**。[渲染循环](../../src/NoiraPlayer.Native/Media/PlaybackGraph.cpp#L1081-L1116)持有播放图互斥锁。[快照](../../src/NoiraPlayer.Native/Media/PlaybackGraph.cpp#L781-L792)取同一把锁，重新读音频时钟，对比最近记录的视频时间。等锁和取样相位都会改变读数。读到的偏差可能大于决定送帧时的差距。

在 1 倍速、素材声音与画面标记对齐、同一时刻和同一帧的前提下，若 `Lᵥ` 为从选帧到画面亮起的剩余时间，`Lₐ` 为相应音频样本从处理到听到的时间，则声早量约为 `R选帧 − D + Lᵥ − Lₐ`。若改在提交后计算，只能使用提交后的剩余时间。已包含的等待不能再加一次。外层快照没有完整的呈现对应关系，不宜直接套用这个公式。

## Noira 已经校正了哪些误差

| 层次 | 当前做法 | 适用范围 |
| --- | --- | --- |
| 音频时间线 | [当前音频时间](../../src/NoiraPlayer.Native/Media/AudioRenderer.cpp#L282-L293)按起点 PTS 加上 [XAudio2 已处理样本](../../src/NoiraPlayer.Native/Media/AudioRenderer.cpp#L342-L351)推进。[音频时钟](../../src/NoiraPlayer.Native/Media/AudioPlaybackClock.h#L20-L68)遇到连续三次有时间戳的缓冲完成，若正向缺口至少 80 ms、与候选值相差不超过 5 ms，重设锚点。 | 恢复断流引起的时间戳缺口。已提交而未处理的音频没有算入进度，不再扣整条排队音频。 |
| 视频追赶 | [单帧过晚](../../src/NoiraPlayer.Native/Media/FramePacing.h#L84-L102)和[持续落后](../../src/NoiraPlayer.Native/Media/FramePacing.h#L134-L171)分别判断。后者先观察 8 帧，要求音画在推进、落后超过 10 ms，跨度至少 250 ms，当前差距大于半帧。异步解码还要有后继帧可用。 | 解决调度前已经落后的情况。若到送帧时还在容差内，之后才排队，这个判据看不到。 |
| 用户调整 | [按输出选择已保存的值，逐帧靠近目标](../../src/NoiraPlayer.Native/Media/VideoPresentationOffset.h#L16-L39)。使用已生效值而非最后一次按键值。[调度目标](../../src/NoiraPlayer.Native/Media/PlaybackGraph.cpp#L1340-L1355)加一次延迟。 | 声音延后通过选用时间戳更靠后的视频帧实现。音频采样时钟、片源 PTS 和定位目标保持原语义。 |
| 外接设备 | 正式版目前没有把输出引擎和画面呈现时间配对后驱动调度。 | 无法从音频样本数、视频硬解标志、零丢帧或文件码率推导电视与回传音响的净差。 |

### 之前的修改是不是起因

- `c79b49ea`（12 月 19 日）已有 HDR 模式排序和分辨率保护。`5eea900e`（12 月 24 日）包含 DV5 和渲染改动，未将提交改为另一种垂直同步间隔。此次 DV8 使用 HDR10 基层，不能按 DV5 转换分支推断。
- `9baf5601`（12 月 26 日，PR #6）相对第一父提交的原生改动集中在音频缓冲、时间线、时钟和工程文件，没有改 HDMI 模式选择、交换链或视频等待门槛。`70143a31` 随后新增了持续落后时的视频追赶。两次改动各自针对不同问题。
- 复核既有本地强制漏两次刷新的三组相位对照，按起始相位 16、27、35 ms 排列。12 月 22 日 `3031f508` 三轮内部中位数为 +114.5、+83.5、+118.5 ms，PR #6 后的 `4459b8de` 为 +81、+79、+77 ms，加入追赶的 `70143a31` 为 +44、+30、+34 ms，最后三轮分别丢 1、2、1 帧。未混入不注入停顿的两组对照。**旧版同样能复现持续落后**。这组模拟没有测到历次版本在电视上的端到端同步，也不能排除某次修改改变了特定素材的触发概率。
- [此前的 Xbox 开播实验](xbox-hdr-startup.md)记录过模式切换后最初几帧的长等待，保持 59.94 Hz 也可发生。它可以改变开始时的相位，无法单独解释几分钟后的稳定听感。

## Kodi 的 Xbox 路径

### 进 HDR 和选刷新率

基线版本的 Noira 在[判断帧的 HDR 类型](../../src/NoiraPlayer.Native/Media/PlaybackGraph.cpp#L1513-L1536)后，经[原生引擎](../../src/NoiraPlayer.Native/NativePlaybackEngine.cpp#L689-L711)进入 HDR 时传入影片帧率，退出时回到 SDR 路径。[候选模式排序](../../src/NoiraPlayer.Native/HdrDisplayModePolicy.h#L20-L38)优先保留当前分辨率，[刷新率权重](../../src/NoiraPlayer.Native/HdrDisplayRefreshRatePolicy.h#L72-L114)对 2.5 倍节奏加罚。举例说，4K 59.94 Hz 桌面播放 23.976 fps 电影，当候选只有同分辨率的 23.976 与 59.94 Hz 两个可用 HDR 模式时，优先 23.976 Hz。若只有 1080p 才支持 23.976 Hz，则优先 4K 59.94 Hz。现有[模式选择测试](../../tests/NoiraPlayer.Native.Tests/DisplayRefreshRatePolicyTests.cpp#L10-L23)覆盖这些选择。[请求失败会在条件允许时改试当前时序](../../src/NoiraPlayer.Native/HdrDisplayController.cpp#L316-L356)，成功路径记下选中的目标模式。

Kodi 21.3 将两项选择分开。[通用设置](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/system/settings/settings.xml#L50-L77)默认允许使用 HDR 屏幕能力，关闭刷新率匹配与跟随显示时钟。[Windows 渲染器](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/windows/RendererBase.cpp#L196-L210)按色彩标记发起切换，[Xbox 路径](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L1361-L1381)调用 [ToggleWindowsHDR](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/platform/win32/WIN32Util.cpp#L1218-L1251)，后者寻找同尺寸、同刷新率且 PQ 支持状态相反的 HDMI 模式。[匹配影片帧率](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L879-L895)有另一套全屏与设置条件。因此同一部片在两款应用上，可能分别运行在 23.976 和 59.94 Hz。必须实测才能确认。

Kodi 22 RC2 的[通用默认值](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/system/settings/settings.xml#L50-L76)变为播放开始和结束时匹配刷新率，[HDR10 切换本身](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/platform/win32/WIN32Util.cpp#L1232-L1259)仍按当前刷新率查找。它还增加了有条件的 [Xbox 低延迟杜比视界输出](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/windowing/win10/WinSystemWin10.cpp#L342-L385)。安装版本、升级保留的设置、设备能力和实际信号均会影响对照。低延迟杜比视界是输出格式名称，不能据此推导口型误差。

### 选帧要看预计显示时刻

- [RenderManager](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1128-L1164)先读共享播放时钟，再加显示延迟和用户微调，减视频延迟与平台调整，得到用于[选帧](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1180-L1199)的目标。[刷新率和播放速度修正后的帧率接近整数比](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1264-L1297)时，还会累计相位误差，超过 30 次后更新垂直同步修正。它和设置里的“同步播放到显示器”是分开的开关逻辑。
- [窗口系统基类](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/WinSystem.h#L99-L113)给未知显示延迟返回负值。[Win10DX](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/win10/WinSystemWin10DX.h#L12-L19) 继承 [Win10 窗口系统](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/win10/WinSystemWin10.h#L60-L69)。[图形上下文](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/GraphicContext.cpp#L926-L947)此时回退到 `(N + 1) × 1000 / 显示刷新率`，其中 N 来自[缓冲设置](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/WinSystem.cpp#L248-L252)，[默认 3](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/system/settings/settings.xml#L3073-L3082)。按这些条件，59.94 Hz 约 66.7 ms，23.976 Hz 约 166.8 ms。**两者相差约 100 ms 来自刷新周期的换算**。它描述相对于 Kodi 自己时钟的选帧提前量，既没有测量电视，也没有证明队列中真有四帧。Noira 没有应用这条公式，不能用这个差值解释或设置 Noira 的滑条。
- 21.3 的[额外微调](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/settings/AdvancedSettings.cpp#L1389-L1400)按刷新率覆盖，[默认 0](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/settings/AdvancedSettings.cpp#L170-L174)。22 RC2 保留[通用回退逻辑](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/windowing/GraphicContext.cpp#L959-L969)，根据[系统 HDR 状态](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L796-L807)读取 [hdrextradelay](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/settings/AdvancedSettings.cpp#L1488-L1507)，[默认也为 0](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/settings/AdvancedSettings.cpp#L230-L233)。[暂停时](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1058-L1080)还会区分渲染到帧缓冲与已经提交到硬件队列的图像。

### 交换链与音频时钟

| 项目 | Kodi 21.3 | Noira 研究基线 |
| --- | --- | --- |
| 交换链 | [CoreWindow](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L554-L572)，[Xbox 用 3 个缓冲](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L664-L681)，[明确请求最多排 1 帧](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L749-L754)，[Present1 同步间隔 1](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L1005-L1015)。 | [XAML SwapChainPanel](../../src/NoiraPlayer.Native/DxDeviceResources.cpp#L182-L207)，[Composition、3 缓冲、FLIP_SEQUENTIAL](../../src/NoiraPlayer.Native/DxDeviceResources.cpp#L256-L283)，[Present 同步间隔 1](../../src/NoiraPlayer.Native/DxDeviceResources.cpp#L1444-L1452)，未显式设置最大排队帧数。 |
| PCM 音频 | [按平台加载设置](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/settings/Settings.cpp#L251-L266)，[默认 XAudio，直通设备 WASAPI](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/system/settings/win10.xml#L19-L31)，[直通默认关闭](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/system/settings/settings.xml#L3253-L3257)。[主混音声部使用 Media 分类](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/AudioEngine/Sinks/AESinkXAudio.cpp#L645-L665)。 | [XAudio2 主混音声部](../../src/NoiraPlayer.Native/Media/AudioRenderer.cpp#L45-L60)沿用 SDK 默认分类。当前对照 SDK 为 GameEffects。由[声道布局策略](../../src/NoiraPlayer.Native/Media/AudioOutput.h#L9-L27)选择 48 kHz PCM 的声道布局。最终接收端格式还取决于主机和电视。 |
| 音频时间 | [XAudio 后端](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/AudioEngine/Sinks/AESinkXAudio.cpp#L190-L227)分开计算提交后未处理的音频与引擎报告的最小输出延迟。[配置时获取](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/AudioEngine/Engines/ActiveAE/ActiveAESink.cpp#L271-L287)后，[流级延迟](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/AudioEngine/Engines/ActiveAE/ActiveAE.cpp#L144-L190)计入此项。[播放位置](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/AudioSinkAE.cpp#L149-L155)从送出帧末端扣流延迟。 | 基于处理过的样本，未再次扣整条音频队列。若未来读取引擎延迟，需要另行验证有效性、采样率、混音路径和方向。 |
| 同步调整 | [ActiveAE 内部误差](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/AudioEngine/Engines/ActiveAE/ActiveAE.cpp#L1974-L2000)另用[不带流参数的延迟计算](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/AudioEngine/Engines/ActiveAE/ActiveAE.cpp#L74-L83)，[满足条件时请求调钟](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayerAudio.cpp#L536-L549)。[垂直同步修正启用时的非对称门槛](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/DVDClock.cpp#L178-L205)只作用于这条误差路径。 | 跟随音频样本，在最终送帧处等待或追赶。不能把 Kodi 的某个误差门槛直接套到 Noira 的外层采样。 |

微软文档将[最大帧延迟](https://learn.microsoft.com/en-us/windows/win32/api/dxgi/nf-dxgi-idxgidevice1-setmaximumframelatency)定义为排队上限。交换链的缓冲数量、允许排队的帧数和实际展示时间是三个量。[Composition 的创建约束](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgifactory2-createswapchainforcomposition)也限制了可直接移植的选项。[音频流分类](https://learn.microsoft.com/en-us/windows/win32/api/audiosessiontypes/ne-audiosessiontypes-audio_stream_category)会影响系统音频策略，文档没有给出可照搬的毫秒差。

## 其他播放器给出的交叉验证

| 方案 | 源码中的处理 | 对 Noira 的意义 |
| --- | --- | --- |
| mpv 0.41.0 | [从写入端 PTS 扣除输出延迟](https://github.com/mpv-player/mpv/blob/41f6a645068483470267271e1d09966ca3b9f413/player/audio.c#L622-L630)，[WASAPI](https://github.com/mpv-player/mpv/blob/41f6a645068483470267271e1d09966ca3b9f413/audio/out/ao_wasapi.c#L39-L76)利用设备位置和高精度时钟校正取样时差。[D3D11](https://github.com/mpv-player/mpv/blob/41f6a645068483470267271e1d09966ca3b9f413/video/out/d3d11/context.c#L289-L338)关联提交编号、显示编号、刷新计数和时间戳，遇到时序断裂会重置。 | 优先关联真实帧。其[向前预测](https://github.com/mpv-player/mpv/blob/41f6a645068483470267271e1d09966ca3b9f413/video/out/d3d11/context.c#L348-L369)使用每刷新提交一次的假设。23.976 fps 视频在 59.94 Hz 上可以一帧占两次或三次刷新，不能直接复制这步。 |
| AndroidX Media3 1.8.0 | [优先使用持续推进的音频时间戳](https://github.com/androidx/media/blob/b7bbc6e2bc3e45ff3ed99884c114c50f03bba5c9/libraries/exoplayer/src/main/java/androidx/media3/exoplayer/audio/AudioTrackPositionTracker.java#L290-L315)。回退时[剔除已知缓冲与异常延迟](https://github.com/androidx/media/blob/b7bbc6e2bc3e45ff3ed99884c114c50f03bba5c9/libraries/exoplayer/src/main/java/androidx/media3/exoplayer/audio/AudioTrackPositionTracker.java#L556-L573)，[平滑播放头并扣剩余延迟](https://github.com/androidx/media/blob/b7bbc6e2bc3e45ff3ed99884c114c50f03bba5c9/libraries/exoplayer/src/main/java/androidx/media3/exoplayer/audio/AudioTrackPositionTracker.java#L585-L603)。视频端[按近期帧节奏和采样到的垂直同步安排释放](https://github.com/androidx/media/blob/b7bbc6e2bc3e45ff3ed99884c114c50f03bba5c9/libraries/exoplayer/src/main/java/androidx/media3/exoplayer/video/VideoFrameReleaseHelper.java#L251-L280)。 | 只修正测得到且此前未包含的部分。时间戳失效要有回退，显示切换要重新收集。 |
| FFplay 8.0 | [默认音频主时钟](https://github.com/FFmpeg/FFmpeg/blob/140fd653aed8cad774f991ba083e2d01e86420c7/fftools/ffplay.c#L322-L328)，[按帧长自适应调整视频等待](https://github.com/FFmpeg/FFmpeg/blob/140fd653aed8cad774f991ba083e2d01e86420c7/fftools/ffplay.c#L1534-L1556)，在 SDL 回调中[估计两个硬件周期与剩余写缓冲](https://github.com/FFmpeg/FFmpeg/blob/140fd653aed8cad774f991ba083e2d01e86420c7/fftools/ffplay.c#L2516-L2521)。 | 这套估计对应 SDL 写入端，不能直接减在 XAudio2 已处理样本上。 |

[Fire TV 开发指南](https://developer.amazon.com/docs/fire-tv/audio-video-synchronization)同样强调连续的音频播放位置。[电视测试方法](https://www.rtings.com/tv/tests/inputs/input-lag)把画面模式、插帧、输入格式分开测量。[Sonos 排查指南](https://support.sonos.com/en-us/article/tv-audio-and-video-are-out-of-sync)区分声音提前与滞后，并提醒检查电视及信号源上的音频处理。电视输入延迟只覆盖视频的一部分，音响延迟又在另一条路径，最终要比较两者的差。

## 本地隔离对照

在 `06034a40` 的独立代码副本中插桩，使用原生播放图、Windows x64、MSVC 优化构建、D3D11 硬解、XAudio2 和未挂到电视的 1280×720 合成交换链。测试视频为合成 HEVC Main 10，3840×1636，24000/1001 fps，DTS 5.1，48 kHz。四个版本的编码画面切片、音频和 1,884 个包的时间信息分别校验一致。码率对照仅向每个视频包增加 312,812 字节 HEVC 填充数据，隔离本地字节量，无法代表弱网或更难解码的电影。

真实 `Present(1,0)` 返回后，在测试副本内等到下一个 41,708 或 16,683 微秒的时间点，再把控制权交还播放图。它模拟提交路径被刷新节奏阻塞，不改变 HDMI，也不模拟电视。另有不注入等待的对照。分别在选帧、提交路径返回和约 500 ms 间隔的外层快照计算 R。每轮 6 或 7 秒，丢弃前 1.5 秒并要求目标调整量已生效。先取轮内中位数，再取同一起始时点的配对差，最后取跨组中位数。数值只描述这些实验，微小差别受计时精度和样本量限制。

| 只改变的条件 | 成对次数 | 选帧时差值 | 提交路径返回时差值 | 外层读数差值 |
| --- | ---: | ---: | ---: | ---: |
| PQ 减 SDR，均 10 位，不注入等待 | 6 | 0 | 0 | −3 ms |
| PQ 减 SDR，均 10 位，模拟 59.94 Hz | 6 | −0.25 ms | +1 ms | 0 |
| PQ 减 SDR，均 10 位，模拟 23.976 Hz | 12 | −0.25 ms | +0.75 ms | −2 ms |
| 75.86 减 15.86 Mbps，同一 PQ 画面，模拟 23.976 Hz | 6 | +1 ms | +0.5 ms | +1.5 ms |
| 模拟 23.976 减 59.94 Hz，PQ，手动 0 | 6 | +4.25 ms | +22.5 ms | +15 ms |
| 模拟 23.976 减 59.94 Hz，SDR，手动 0 | 6 | +0.75 ms | +16 ms | +9.5 ms |
| 模拟 23.976 减 59.94 Hz，PQ，开播即延后 100 ms | 8 | +17.5 ms | +38.25 ms | +32.5 ms |

- 表中时序对照复用前六组相位，正序和反序只合并到颜色对照的 12 对中。模拟 23.976 Hz 时，PQ 减 SDR 的提交后差值从首轮的 +5.5 ms 变为交换顺序后的 −4 ms。12 对范围 −15.5 到 +19 ms。先对同相位的两种顺序求平均，再取这 6 个平均值的中位数得到 +0.25 ms。没有稳定的百毫秒级颜色偏移。实际电视切 HDR 后增加的处理不在实验覆盖内。
- 模拟 23.976 Hz、开播即延后 100 ms 时，8 轮 R 的选帧中位数为 +9.5 ms，提交路径返回后为 +44.75 ms，快照为 +47.5 ms。1,053 个稳定帧中有 493 个在送帧时偏差绝对值不超过 10 ms、返回时却达到 +35 ms 以上。与 Xbox 上的 +45 ms 量级相近，这只证明一种可能的形成机制。
- 这 8 轮在前 1.5 秒各跳 2 帧，同样设置模拟 59.94 Hz 时没有跳帧。两组稳定段都没有新增丢帧。实际 Xbox 从开播到切换设置包含其他操作，不能把累计 10 帧归因于同一机制。
- 另做 12 轮桌面离屏对照，组合默认排队上限 3 或请求 1、默认 GameEffects 或显式 Media，每组 3 轮。设备回读设置成功。高精度时钟与报告编号匹配的 DXGI 反馈约 240 Hz，四组提交开始到反馈时间戳的中位数在 6.76 到 7.10 ms 之间，引擎最小延迟读数约 39.9 ms。只配对刷新计数相同、编号可追溯且时间有效的反馈，有未配对的编号。这个环境没有显示可移植的收益，不能据此推算 Xbox 队列深度或 Sonos 延迟。
- 共 112 轮，含最初 24 轮沿用测试工具 SDR 8 位与 PQ 10 位的探索对照。表中颜色对照使用另外 48 轮，两边均验证 10 位、设置色彩空间成功且视频处理器转换有效。其余为 12 轮码率、16 轮带手动设置和 12 轮桌面队列与音频分类。所有轮次成功硬解，稳定段共 12,457 次呈现，未新增丢帧。这里报告的是插桩短测试，不能替代正式性能回归或 Xbox 验收。

## 怎样判断可以少调多少

### 用同一组短片分离原因

这次还制作了两对独立校准片。立体声 FLAC 和仅中置有短音的 AC-3 5.1 各有 SDR、HDR10 两版。四份视频切片一致。制作时实测 AC-3 编解码的固定延迟为 256 个采样，生成信号时已抵消。解码后 36 组标记起点一致。四支片在桌面原生播放图中各播 19 秒，均硬解、零丢帧、零音频断供。尚无这四支片的电视实拍。用它们诊断时，先固定音频比较画面，再固定画面比较声音。

1. 先选择 3840×2160、24000/1001 fps、HEVC Main 10 的两份 48 kHz 无损立体声版本。一份标记 BT.709，另一份标记 BT.2020 / PQ 并携带 HDR10 元数据。每 48 帧在中心显示约 125 ms 亮块，第一帧起点与短音相同。每视频帧正好 2,002 个音频采样，每个标记相隔 2.002 秒。以实际解码后标记时间为准。
2. 两款播放器都直接播放原文件，确认没有转码、色调映射或换轨。先记录并暂时归零测试片的有效延迟，电视和音响保持同一设置。记录两个播放器的版本、Kodi 刷新率匹配、是否直通、主机输出的实际分辨率和刷新率、电视画面模式、HDR10 或 DV 状态、音响收到的格式。先比较相同格式 PCM，再单独改变音频输出。立体声对照不能代表电影的所有多声道路由。
3. 固定同一录制设备、位置和帧率，保留原速原声，中心对准标记。每组交换先后顺序重播，分开比较开播、稳定播放和定位恢复。每次报告配对数、首次亮起时间减短音到达时间的中位数与范围。正值表示声音先到。普通录像包含相机自身时差、曝光、屏幕扫描和声传播时间，适合相同条件的相对比较。
4. 先在**同一实际 HDMI 模式**下比较 Kodi 与 Noira，再只变刷新率，最后在同一刷新率下比较 SDR 和 HDR10。可以先用 Kodi 的匹配选项对齐 Noira 的实际输出，核对电视信号，无法对齐时标记未配对。避免为一次实验改动整机默认或覆盖已保存的个人延迟。

| 观察结果 | 下一步 |
| --- | --- |
| 同一 HDR10 和音频格式下，固定刷新率后两个播放器差距缩小 | 优先评估将 HDR 与刷新率匹配解耦。同时检查 24 帧电影在 60 Hz 的不均匀节奏，不强制所有影片改 60 Hz。 |
| 同一输出格式、刷新率下仍主要是 Noira 声音先到 | 比较已提交帧到合成器反馈的时间，单独试最大帧延迟 1。若仍有差距，再验证送帧提前量和音频处理时钟。 |
| 两款播放器从 SDR 切到 HDR10 都增加相似的声早量 | 固定电视画面模式，单独对比插帧等处理。外部残差由电视或手动校准承担，避免双重补偿。 |
| 只换 PCM、直通或声道布局就变了 | 优先比音频输出路径和接收端格式。相同电视并不保证相同的回传处理。 |
| 已知同步片对齐，只有某个片源或音轨偏 | 查该版本音轨起点、剪辑与封装，优先用片内设置，不改整机默认。 |

### 值得做的最小工程实验

1. 在切换成功后通过 [GetCurrentDisplayMode](https://learn.microsoft.com/en-us/uwp/api/windows.graphics.display.core.hdmidisplayinformation?view=winrt-26100) 回读模式，将[系统读回的刷新率](https://learn.microsoft.com/en-us/uwp/api/windows.graphics.display.core.hdmidisplaymode?view=winrt-26100)、请求值和电视信号面板的读数分列。记录选帧时 A、V、D 和 QPC，提交开始与返回的 QPC。将提交编号关联到对应的 PTS，再用 [DXGI 帧统计](https://learn.microsoft.com/en-us/windows/win32/api/dxgi/nf-dxgi-idxgiswapchain-getframestatistics)核对真正有反馈的帧。失败、失联、编号倒退或未配对时保留未知。低频读取 [XAudio2 引擎延迟](https://learn.microsoft.com/en-us/windows/win32/api/xaudio2/ns-xaudio2-xaudio2_performance_data)，与[已处理样本](https://learn.microsoft.com/en-us/windows/win32/api/xaudio2/ns-xaudio2-xaudio2_voice_state)分列。只在诊断中采集，缓冲后批量输出。
2. 在隔离试验中每次只改一个因素，依次对比刷新率策略、排队上限、音频流分类。若排队可减，优先消除多余等待。核实选择的模式、系统反馈和外部录制是否同时改善。平滑度、开播时间、定位恢复、回退、音频断供、实际丢帧和 P95/P99 帧间隔都要一起看。
3. 有可靠反馈后，用同一时间基准估计一帧从决策到呈现的剩余代价，减去未计入的音频输出代价。若画面路径更慢，应让该帧更早进入可呈现状态。只在最后送帧处考虑这份差值，和既有等待提前量统一计算。不要把滑条值当训练标签，不要将预估直接写入音频时钟，也不要让估计误差触发大批追帧。
4. 启动、定位、暂停恢复、换轨、设备重建、显示切换和断流后重新建立有效样本。计数器不可用或方向不稳定就维持原策略。已有补偿的用户需要独立复核，避免新旧校正叠加。

当固定输出模式或缩短呈现队列就能使零补偿对齐，播放器有机会消除这一部分手动调节。即使 DXGI 和 XAudio2 都有稳定反馈，电视内部处理及回传设备的实际差值仍需外部测量。
