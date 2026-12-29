# Xbox 保持刷新率后，Kodi 怎样处理电影节奏

[Noira 的实机队列实验](xbox-av-queue-study.md) · [两款播放器的时钟与延迟计算](xbox-av-timing-study.md) · [Xbox 选帧策略实测](xbox-refresh-selection.md) · [Noira 正式调度](refresh-alignment-release.md)

**限制排队能缩短画面到达时间，不能让每个电影帧在 59.94 Hz 屏幕上停留一样久。** Kodi 21.3 的 Windows DXVA 路径明确处理 3:2 重复显示。相同输入帧、相同输出场和处理参数不变时，直接复用上次已处理的图像，省去重复的视频处理。这条路径用重复显示适配刷新率，不插入新的运动画面。见[输出速率](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/HwDecRender/DXVAHD.cpp#L181-L184)和[处理结果复用](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/HwDecRender/DXVAHD.cpp#L418-L440)。

下面区分源码行为、固定时序推算和 Noira 实测。范围为 Xbox 上的逐行视频点播。没有采集同一段 Kodi 的 HDMI 信号、电视发光或音响出声。Kodi 版本、保留的设置、电视后处理都可能改变体验。

## 哪些机制默认工作

| 机制 | [Kodi 21.3](https://kodi.tv/article/kodi-21-3-omega-release/) | [Kodi 22 RC2](https://kodi.tv/article/kodi-22-piers-rc-2/) |
| --- | --- | --- |
| 进入 HDR10 | [按当前尺寸和刷新率找 HDR 模式](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/platform/win32/WIN32Util.cpp#L1222-L1251)，在 Xbox 上[保留交换链并改色彩空间](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L1361-L1407) | [HDR10 查找仍匹配当前刷新率](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/platform/win32/WIN32Util.cpp#L1231-L1259) |
| 另按片源选择刷新率 | [默认关闭](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/system/settings/settings.xml#L50-L76) | [默认在开始和停止播放时调整](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/system/settings/settings.xml#L50-L76) |
| 跟随显示时钟变速 | 默认关闭 | 默认关闭 |
| DXGI 驱动排队上限 | [请求 1 帧](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L749-L755) | [请求 1 帧](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/rendering/dx/DeviceResources.cpp#L742-L749) |

表中为新配置的默认值。Windows Store 在通用设置之后还会加载 [Windows 和 Win10 定义](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/settings/Settings.cpp#L257-L266)，未发现它们另改这两项播放开关。已有用户设置和实际输出以本机为准。

开启刷新率匹配后，[全屏播放](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L879-L897)可另行选择输出。21.3 先查覆盖规则，再在[允许的模式](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/Resolution.cpp#L71-L125)中尝试[同帧率、双倍和 2.5 倍](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/Resolution.cpp#L127-L233)，还会按桌面尺寸重试。使用自设列表时，双倍和 3:2 各有开关。关闭匹配能避免为片源单独换频，进入 HDR 仍可能触发 HDMI 握手。查看[播放设置](https://kodi.wiki/view/Settings/Player/Videos)和[显示设置](https://kodi.wiki/view/Settings/System/Display)。

## 平时如何稳住画面和声音

1. **先准备帧，再限制最后一道排队。** 21.3 的[播放器缓冲池至少有两格](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L180-L206)，[Xbox 交换链有三个缓冲](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L668-L679)，[提交同步间隔为 1](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L1006-L1015)。这些和[驱动排队上限](https://learn.microsoft.com/en-us/windows/win32/api/dxgi/nf-dxgi-idxgidevice1-setmaximumframelatency)是独立参数。Noira 的 [Composition 交换链](https://learn.microsoft.com/en-us/windows/win32/api/dxgi1_2/nf-dxgi1_2-idxgifactory2-createswapchainforcomposition)还有自己的翻转模式要求。减少最后一道排队无需缩减读流、解码缓冲或更换交换链类型。
2. **按目标时刻选帧。** [渲染器](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1128-L1236)以播放时钟和预计显示代价判断该轮应显示哪一帧。后面的候选帧也到期时，轻度迟到允许约 0.98 个刷新周期的余量，迟到累积后可跳过旧帧。[额外的相位微调](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1264-L1297)只在刷新率与有效帧率之比或倒数距整数小于 0.0005 时开启。满足条件时，[相位误差](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1145-L1164)每累计 31 次会更新一次。59.94 / 23.976 = 2.5，不符合这项修正的启用条件。
3. **避免反复追赶。** 默认[检测片源帧率](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/settings/AdvancedSettings.cpp#L163-L170)，在[确定稳定帧率或放弃检测](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayerVideo.cpp#L976-L1076)前限制因迟到而要求解码器主动丢帧。此后还会[扣掉已跳过但尚未到达显示时刻的帧](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayerVideo.cpp#L1116-L1161)，[没有后续数据时撤回丢帧请求](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayerVideo.cpp#L549-L577)。渲染器仍可跳帧。开播、预滚、解码丢帧和呈现迟到应分开统计。
4. **音频反馈和显示同步分开。** 21.3 普通点播默认用[音频反馈](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayerAudio.cpp#L530-L550)校正播放时钟。打开“同步播放到显示器”才启动[显示参考时钟](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoReferenceClock.cpp#L47-L53)。Xbox 的 Direct3D 路径尝试[等待垂直消隐](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/windows/VideoSyncD3D.cpp#L82-L130)和[读取实际刷新率](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/windows/VideoSyncD3D.cpp#L166-L180)。此时可[变速并重采样](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayerAudio.cpp#L586-L609)，同时[禁用音频直通](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayerAudio.cpp#L78-L89)。仅限制队列或开启 HDR 不会启动这套变速机制。

按[21.3 点播同步模式和 5% 调速上限](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayerAudio.cpp#L133-L145)与[时钟公式](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/DVDClock.cpp#L230-L261)推算，开启显示同步、参考时钟有效且输出为 60000/1001 Hz 时，24 和 25 fps 都可调到约 23.976 fps，原生 23.976 fps 仍呈 3:2。50 fps 所需调整超过该上限。这个选项会改变播放速度，不能用来推导固定音频补偿。

## 一次刷新怎么决定画哪一帧

Kodi 21.3 在 [应用主循环](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/application/Application.cpp#L1938-L1953)中推进状态并按需要绘制。[渲染管理器](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L271-L333)有待显示帧时调用 [PrepareNextRender](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1115-L1236)。它按显示刷新率算出一刷的时长，把播放时钟加上显示延迟得到本次要覆盖的时间点。

- 候选帧已经到期时，取队列中合适的一帧。积压足够大时允许越过旧帧。
- 候选帧还差不到一刷就到期、上一轮也未使用双槽路径时，可以提前切到它。此时保存上一帧的编号，更新记录的显示时间时扣去半刷。[22 RC2 也保留了这段逻辑](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1112-L1176)。不能把这半刷当作给所有电影新增的固定音频延迟。
- [逐行视频的渲染调用](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L820-L829)把当前和上一帧的编号传给 [Windows 渲染器](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/WinRenderer.cpp#L206-L218)。[后端基类](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/windows/RendererBase.cpp#L225-L250)选用当前编号。即使看见两个编号，也不能据此推断混合两帧或插帧。重复的输入可[复用视频处理结果](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/HwDecRender/DXVAHD.cpp#L418-L440)。
- [Win10 的提交入口](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/win10/WinSystemWin10DX.cpp#L40-L53)仅在有绘制结果时执行提交。最终调用的是 [Present1(1, …)](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/rendering/dx/DeviceResources.cpp#L1006-L1015)。电影帧的停留由选帧和刷新共同决定，没有把 2、3 写死在提交参数中。

Noira 目前在[音频时钟接近目标后再渲染](../../src/NoiraPlayer.Native/Media/FramePacing.h)。视频提前容差是 10 ms，另有 3 ms 渲染提前量。即使长期平均速度正确，离散的音频采样、唤醒和提交耗时也能把本来接近刷新边界的帧推到另一侧。在同一刷新率下，Noira 可以用最近的显示反馈确定下一次提交时机，保留现有音频时钟、丢帧策略和手动补偿。[实机回放分析和 PC 原型对照](cadence-projection.md)列出了收益与局限。

## 断流期间谁管理 HDR

Kodi 在[配置渲染器时](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/windows/RendererBase.cpp#L193-L210)保存初始 HDR 状态，并在允许自动切换时按画面类型决定是否更改输出。[后续图像](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/windows/RendererBase.cpp#L581-L669)可以触发 HDR 或 SDR 切换。[渲染器销毁时](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/windows/RendererBase.cpp#L140-L160)根据初始状态决定是否还原。这里能确认的是模式跟随渲染器和图像类型，无法保证每种网络故障都保留同一个 Kodi 渲染器。

Noira 的播放页在读流失败后还会提供重试。保留已取得的显示模式和色彩空间，下一次开流时让首个有效画面选择输出，可以避免临时黑帧误触发一次 SDR 切换。参见 [HDR 失败与重试验证](hdr-retry.md)。

## 切换、卡顿和恢复

- [初次配置后的 50 ms](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L251-L291)是等待渲染队列离开空闲状态的上限，不能拿它代表电视已显示首帧。当收到[显示丢失通知](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayer.cpp#L5140-L5161)时，播放器通知音视频线程暂停，暂停时钟并清理渲染器。收到恢复通知再继续。[刷新率切换后的可选等待](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/windowing/win10/WinSystemWin10.cpp#L594-L622)推迟的是重置通知，[默认值为零](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/system/settings/settings.xml#L2760-L2767)。不能推断每次只改 HDR 都会收到这对通知。
- [进入缓存状态](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayer.cpp#L3080-L3118)可以暂停共享时钟及两路播放。需要两路重新对齐时，根据[起始时间和已缓存时长](https://github.com/xbmc/xbmc/blob/a3a448d26b8d560a65655dab2cd122994dc4e146/xbmc/cores/VideoPlayer/VideoPlayer.cpp#L2035-L2092)重建共同起点。22 RC2 在[帧率变化](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L99-L114)时显式重置相位和迟到状态。[时钟暂停期间](https://github.com/xbmc/xbmc/blob/d686683a55d50e576dd282f53fb2bf9914931b38/xbmc/cores/VideoPlayer/VideoRenderers/RenderManager.cpp#L1069-L1101)还区分可重新选帧的路径与已交给硬件平面的帧，前者不再继续叠加显示提前量。

## 测试时允许哪些节奏

下表是 **60000/1001 Hz、原速、固定帧率** 的理想离散时序，按刷新率除以片源帧率约分得到。假设每次刷新显示最近到期的帧，渲染和传输均不超时。它用于校验调度算法，不要求实机对短窗口逐项命中。每次刷新约 16.683 ms。

| 片源 fps | 一个完整周期 | 理想节奏 |
| --- | --- | --- |
| 24000/1001 | 2 帧占 5 次刷新 | 每帧交替停留 2 或 3 刷，约 33.37 或 50.05 ms |
| 24 | 1001 帧占 2500 刷 | 503 帧停留 2 刷，498 帧停留 3 刷 |
| 25 | 1001 帧占 2400 刷 | 603 帧停留 2 刷，398 帧停留 3 刷 |
| 50 | 1001 帧占 1200 刷 | 802 帧停留 1 刷，199 帧停留 2 刷 |
| 60000/1001 | 每帧 1 刷 | 理想情况下每帧占用一次刷新 |
| 60 | 1001 帧只有 1000 刷 | 原速持续播放时，约每 16.68 秒少一个显示机会 |

**对 Noira 的建议。** 在 PC 用有理数和不同起始相位检验帧选择。取相邻有效 PTS 的时间差乘实际刷新率，保留跨帧的小数余量。不要逐帧独立四舍五入，也不要把 59.94 记录成 60。用 [DXGI 帧统计](https://learn.microsoft.com/en-us/windows/win32/api/dxgi/ns-dxgi-dxgi_frame_statistics)核对相邻、连续、可配对的实际显示间隔。预期重复、额外停顿和缺失反馈分开报告。模式改变、暂停、跳转、断流后要重建连续段。

[Noira 的间隔统计](presentation-timing.md#刷新节奏和提交阻塞)显示，Xbox 在 59.94 Hz 下即使 2 刷与 3 刷总数相同，局部仍可能连续两帧都占 2 刷。只看平均帧率会漏掉这种不均匀。

[Noira 后续实测](presentation-timing.md)验证了同时保持刷新率和限制队列的效果，包括启动、跳转和暂停恢复。短片不能覆盖长播。PC 能验证时序计算和本机驱动行为，Xbox 还需核对 HDMI 模式与主机负载。
