# Xbox 经电视回传音响时的音画同步

[Xbox 播放验收](xbox-playback.md) · [Xbox 诊断采集](../../tools/harness/integration/XboxIntegration.md) · [播放回归](../../tools/harness/README.md) · [Kodi 与 Noira 的时序对照](xbox-av-timing-study.md)

## 结论

保留音频主时钟和视频追赶。**默认额外延迟为 0 ms**。只有在同一套输出设备上反复测出方向一致的端到端偏差，才值得设置固定补偿。断流造成的时间戳缺口、视频持续落后和外接设备的固定延迟需要分别处理。

Xbox 用 HDMI 连接电视，电视将声音经 ARC 或 eARC 回传条形音响时，声音和画面在电视处走两条路线。电视可以推迟画面，音频转换、回传和音响处理也可能推迟声音。知道接了音响，仍无法断定先到的是哪一个。

## 看懂数字

| 名称 | 正值 | 负值 |
| --- | --- | --- |
| 内部读数，音频时钟减最近提交的视频时间戳 | 音频时钟领先 | 视频时间戳领先 |
| 外部测量，同一标记的屏幕亮起时刻减短音到达时刻 | 先听到声音 | 先看到画面 |
| 建议的“音频延迟”设置 | 声音往后移 | 声音相对提前，等效于让画面稍晚显示 |

比如，实测短音比亮块早 30 ms，可试音频延迟 **+30 ms**。若短音晚 30 ms，可试 **−30 ms**。这里的数值来自同一事件的外部测量。仅凭日志里的 +8 ms，无法得出该设 +8 或 −8 ms。电视菜单的数值也要先查明单位、正负方向和作用对象。

在正常速度、连续播放、音视频源标记对齐的近似条件下，用户听到的声音领先量约为“内部读数 + 画面剩余延迟 − 声音剩余延迟”。观测点、音频处理周期、显示刷新相位和一帧的保持时间都会影响估计。23.976 fps 的一帧约 41.7 ms，采样瞬间的最近一帧可以比音频时钟早一部分帧时长。让每次采样都等于零没有物理依据。

[ITU-R BT.1359-1](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf) 第 1 页和附录列出的早期电视主观实验中，平均可察觉边界约为声音早 45 ms、晚 125 ms。受试者对声音先到更敏感。这是特定实验的群体统计，不能用来否认个体体验、设播放器固定偏置或评价每次内部时钟采样。

## 业界有哪些做法

| 设计问题 | 实现和适用边界 | 对 Noira 的启发 |
| --- | --- | --- |
| 播放中由谁领时 | [Fire TV 开发指南](https://developer.amazon.com/docs/fire-tv/audio-video-synchronization)建议以持续播放的音频为参考。[FFplay 8.0](https://ffmpeg.org/doxygen/8.0/ffplay_8c_source.html#l01534)按帧时长及主时钟偏差缩短或加长视频等待，也会在[更新音频时钟](https://ffmpeg.org/doxygen/8.0/ffplay_8c_source.html#l02519)时估计尚未出声的数据。 | 保持音频连续。小偏差用调度消化，持续落后再追帧。音频时间戳有缺口则单独处理。 |
| 是否跟随屏幕 | [mpv](https://mpv.io/manual/stable/#options-video-sync)有音频主时钟和显示同步等模式。显示同步可微调播放速度并重采样音频，依赖可靠的刷新率和呈现节奏。[Kodi](https://kodi.wiki/view/Settings/Player/Videos#Sync_playback_to_display)的显示同步模式会关闭音频直通。 | 暂无证据说明需要持续变速。先测正常速度下的长期漂移和显示节奏，再决定是否值得增加重采样。 |
| 音频还要多久才能播放 | [Kodi 的 XAudio2 后端](https://github.com/xbmc/xbmc/blob/f0232910490189b97717bc5d309aec2e5751d6d3/xbmc/cores/AudioEngine/Sinks/AESinkXAudio.cpp#L189-L219)分别计算已提交但未处理的音频和引擎报告的延迟。[AndroidX Media3 1.8.0](https://github.com/androidx/media/blob/1.8.0/libraries/exoplayer/src/main/java/androidx/media3/exoplayer/audio/AudioTrackPositionTracker.java#L515-L557)过滤异常延迟，在回退路径中校正播放位置。 | 明确时钟起点。已经按处理过的样本计时，就不能再次扣掉所有排队音频。读不到设备延迟时保留未知。 |
| 画面何时真的出现 | [Media3 的帧释放逻辑](https://github.com/androidx/media/blob/1.8.0/libraries/exoplayer/src/main/java/androidx/media3/exoplayer/video/VideoFrameReleaseHelper.java#L236-L258)将释放时间对齐到刷新周期。[DXGI](https://learn.microsoft.com/en-us/windows/win32/direct3ddxgi/dxgi-flip-model)可对照提交编号、系统呈现编号和刷新计数。 | 区分渲染决定、提交、系统呈现和电视发光。首次读取、切换模式、离屏渲染或统计异常时不推断队列为空。 |
| 手动调整与记忆 | [mpv 的音频延迟](https://mpv.io/manual/stable/#options-audio-delay)允许正负值。[Kodi 播放菜单](https://kodi.wiki/view/Video_playback#Audio_Settings)允许调整当前片并显式设为默认。[VLC Android](https://docs.videolan.me/vlc-user/android/3.X/en/video/video_player.html)有 50 ms 步进、复位和听到／看到时分别点按的操作，还可[选择按影片保存](https://docs.videolan.me/vlc-user/android/3.X/en/more/settings/extra_video.html)。 | 用“声音提前”“声音延后”描述动作。避免把某一部影片的偏差默认为整台设备的偏差。 |
| 不同输出模式 | [Kodi 21.3 与 22 RC2 的 Xbox 路径](xbox-av-timing-study.md)都按显示时序选帧。21.3 的额外微调按刷新率覆盖，22 RC2 还支持默认值为 0 的 HDR 附加延迟。 | 先核对实际刷新率、输出色彩模式、音频格式和队列。仅凭文件帧率、DV 标签或分辨率不足以选择补偿。 |
| 外部校准 | [Apple TV 的无线音频同步](https://support.apple.com/en-ca/guide/tv/atvb228b7711/tvos)使用 iPhone 校准多个扬声器间的声音。[Netflix Electric Eye](https://netflixtechblog.com/announcing-electric-eye-2bb8ffcf9b1b)用摄像头和音频识别已知标记，重复测量并说明采集精度。 | 扬声器间对齐和声画对齐是不同测量。判断电视与音响的最终差值，需要同时采到屏幕和声音。 |

## Xbox、电视和 Sonos Beam

1. **先确认 Beam 实收格式。** 在 Sonos App 的“正在播放”页看控制区上方的格式标识，或在系统信息里看 Audio In。记下电视实际是否在用 ARC 或 eARC、画面模式、刷新率和 HDR 状态。片源的 DTS、E-AC-3 标签只描述输入。[Sonos 的查看方法](https://support.sonos.com/en/article/check-your-sonos-home-theater-audio-format)
2. **区分回传能力。** [HDMI Forum 第 45 页](https://hdmiforum.org/wp-content/uploads/2017/11/HDMI-Forum-2.1-November-Release-Presentation-EN.pdf#page=45)把口型同步校正列为 ARC 可选、eARC 必需。支持该机制不能证明整条链路残差为零。[HDMI LIP](https://hdmi.org/spec2sub/lip)是另一种由信号源协调多设备延迟的机制。此处未确认硬件或 UWP 能取得相应数据。
3. **按型号判断可用格式。** [Sonos 支持表](https://support.sonos.com/en-us/article/supported-home-theater-audio-formats)列出全系支持立体声 PCM、Dolby Digital 和 DTS（Sonos S1 系统不支持 DTS）。Beam 一代的对照以这些格式为准。Beam 二代还支持 Dolby Digital Plus，接收多声道 PCM 和 TrueHD 需要 eARC。电视和主机也要支持相应路径。[电视要求](https://support.sonos.com/en-us/article/tv-requirements-for-sonos-home-theater-speakers)
4. **一次只调一处。** 如果确实先听到声音，Sonos 的 TV Dialog Sync 可以再延迟声音。如果先看到画面，继续增加该值会加剧偏差。此时先排查电视或信号源的额外音频处理，必要时临时对比立体声 PCM，记录后恢复原格式。这个对照可能失去环绕声，不能当作通用修复。[Sonos 排障说明](https://support.sonos.com/en/article/tv-audio-and-video-are-out-of-sync)

[Xbox 的音频直通](https://news.xbox.com/en-us/2021/05/11/may-2021-xbox-update/)面向支持该路径的媒体应用。当前 Noira 的[音频解码器](../../src/NoiraPlayer.Native/Media/AudioDecoder.cpp)和[渲染器](../../src/NoiraPlayer.Native/Media/AudioRenderer.cpp)把已解码 PCM 交给 XAudio2。[输出布局选择](../../src/NoiraPlayer.Native/Media/AudioOutput.h)使用 48 kHz 浮点 PCM，可依声道能力选择多声道或立体声。系统最终发给电视、电视再发给音响的格式要另行确认。不要假设 Xbox 打开直通开关就会让当前播放器透传 DTS。

**已有舒适的电视设置时，先保留它。** 记录菜单名称、数值、电视输入端口及当前画面和声音模式。保持播放器的额外补偿为零，不在音响上重复补偿。以后只有切换到其他模式也能稳定复现差异时，才单独对照。电视菜单可能作用于多个应用，不能照搬这个值作为播放器的默认延迟。

## 不同影片的体感不同时

先比较同一片源、同一音轨的重复播放，再比较不同版本。每次定位后重新统计，保留进度区间、样本数、中位数和范围。只取各次都覆盖的片内时间，能匹配同一帧的时间戳时再做逐帧配对。不要把几次回看混成一条连续曲线。若两段的样本数量相差很大，合并后的中位数会更接近较长的那段。

| 控制条件 | 观察结果 | 优先排查 |
| --- | --- | --- |
| 同一版本、同一段、同一输出模式 | 每次跳转后读数不同，每一遍内部相对稳定 | 定位恢复时的首帧、音频启动时刻、呈现队列与采样相位 |
| 同一输出路径和画面模式 | 只有一部片或某条音轨重复偏向同一侧 | 该版本的音视频时间戳、混音或对白，先试本次播放的临时调整 |
| 多个片源，固定音频格式 | 只在某种实际刷新率或 HDR 模式稳定偏向一侧 | 显示处理和对应的模式补偿 |
| 同一画面模式，切换电视扬声器与外接音响 | 随音频路径或音响实收格式稳定变化 | 电视音频处理、回传和音响 |

这些对照帮助选择下一项测量。只有内部采样时，不能据此认定混音、电视或音响有故障。

## Noira 已实现的部分

- [显示输出与测量](presentation-timing.md)在进入 HDR 时优先保留原刷新率。SDR 与 HDR 都请求 DXGI 队列上限 1。不改用户保存的声音延迟。曾为旧版 HDR 设置较大补偿时，可以先在当前片源试听 0 ms，确认后再决定是否改默认值。

- [音频时间线](../../src/NoiraPlayer.Native/Media/AudioPlaybackClock.h)根据音频处理进度推进，在正常播放中遇到连续、稳定的正向时间戳缺口才重新定位。三个连续已完成缓冲要有至少 80 ms 的正向缺口，且候选差距在 5 ms 内。它不估算外接音响的延迟。
- [视频调度](../../src/NoiraPlayer.Native/Media/FramePacing.h)保留单帧过晚丢弃门槛，为 2.5 个帧时长和 40 ms 中较大者。另一路观察持续落后。音视频时间戳都要推进，候选画面必须持续落后超过 10 ms。前 8 帧只观察，跨度至少 250 ms，当前差距还要大于半帧，才尝试追一帧。每次校正后从头观察。
- [播放图](../../src/NoiraPlayer.Native/Media/PlaybackGraph.cpp)在异步解码时还会检查后续帧是否就绪。暂停、定位、切轨和断续样本会中断观察。实际跳过的帧照常计入丢帧，避免把追帧当作网络储备不足。
- [手动补偿](../../src/NoiraPlayer.Native/Media/VideoPresentationOffset.h)只在视频最终调度时选择当前实际输出的值。HDR 片源降为 SDR 输出时使用 SDR 默认值。不按片名、码率、电视、音响或刷新率估算延迟。
- [电影刷新对齐](refresh-alignment-release.md)复用已应用补偿的同一目标。它只影响最后一次等待，不能改写解码时间戳、音频位置或用户偏好。切音轨和未缓存的内嵌字幕保留两路各自的位置。连续暂停换轨沿用上一次有效音频位置，直到新音轨有数据。

## 调整与保存

1. 在浏览页顶栏的「设置」中，分别调整本机 SDR 和 HDR 的默认值。初始均为 0 ms。左右每步 5 ms，范围为 ±250 ms。左侧让声音提前，右侧让声音延后。确认保存后生效，「全部归零」仍需保存。已有单独设置的片源不变。
2. 进入「播放选项 → 音画同步」。先看正在使用的输出与数值。左右调整即可试听，B 取消试听，A 或「仅保存到此片源」在本机记住当前账号、影片和版本的选择。同一已保存账号切换线路会保留该选择。单独保存 0 也会覆盖非零默认值。恢复跟随后重新使用当前输出的默认值。
3. 试听时或单独保存后均可选「设为默认值…」。按 B 返回上一级，保留正在试听的值，不写入设置。首项只更新当前输出，保留另一个默认值。选「所有影片（SDR 和 HDR）」将替换两个默认值。两者都会让当前片源恢复跟随，其他片源的单独设置不变。

正值 D 表示声音延后。音频队列可用时，视频等待、单帧过晚判断和持续追帧共用同一个调度目标「原始音频时钟 + D」。只有成功呈现的帧推进补偿，每帧最多变化 5 ms 和帧时长的 10% 中较小的一项。首帧、定位落点及无音频队列时不应用额外偏移。补偿不写入音频时钟、媒体进度、字幕时间戳或续播点。固定刷新率下，追到更早的显示时刻可能需要跳帧，反向调整可能延长某些帧的显示时间。5 ms 是设置步长，实际呈现受帧率和刷新率限制。

[Get-XboxEvidence.ps1](../../tools/harness/integration/Get-XboxEvidence.ps1) 的 `-IncludeSync` 按播放阶段保留「音频时钟 − 画面 PTS」的原始差值。有非零补偿时再给出已生效补偿及残差。先对每个样本计算「原始差值 + 已生效补偿」，再统计残差的中位数。正残差表示音频比目标早。回归测试应在两项默认值归零、测试片源跟随默认值时进行。原有原始时钟验收标准不变。

新版本还会在同一段中提供 `modeRefreshHz` 和 `presentation`。先看实测刷新率与 `returnToDisplayMs`，再看引擎估计和 `outputLeadMs`。后者为正表示软件估计声音偏早。配对样本不足时检查 `state`，缺失反馈不能当作零偏移。参见[字段与旧时钟的对应关系](presentation-timing.md#怎样读报告)。

## 外部测量的限制

在设备支持时，分开记录渲染决策偏差、提交后时钟差、音频引擎延迟和 DXGI 呈现反馈。微软把 [SamplesPlayed](https://learn.microsoft.com/en-us/windows/win32/api/xaudio2/ns-xaudio2-xaudio2_voice_state)定义为音频源已处理的采样数，[CurrentLatencyInSamples](https://learn.microsoft.com/en-us/windows/win32/api/xaudio2/ns-xaudio2-xaudio2_performance_data)提供最小延迟估计。不能把文档中的 Xbox 360 数值套用到新主机。用有效呈现编号关联实际帧时间戳，避免把待呈现帧数简单乘以片源帧长。接口不支持、交换链离屏、编号不可信、刚切换刷新率，都应标记未知。先验证开销和可靠性，观测不直接驱动校准。

## 怎样验证

| 问题 | 验证方法 |
| --- | --- |
| 断流后持续错位 | 用 [av-sync-recovery](../../tools/harness/av-sync-recovery.mjs) 分别验证只停供和 0.5、1.5、10 秒音频时间戳缺口，同时检查片内绝对时间和画面推进。 |
| 没有卡死，声音却一直偏早 | [原生测试](../../tests/NoiraPlayer.Native.Tests/FramePacingTests.cpp)模拟 23.976 Hz 下漏 0、1、2 次刷新。正常时不应多跳帧，恢复后不能反复追赶。 |
| 两路时钟接近，HDR 口型仍不对 | [重放 Xbox 反馈](../../tests/NoiraPlayer.Native.Tests/PresentationTimingTests.cpp)，再运行 [PC 显示测试](../../tools/harness/measure-presentation.mjs)检查交换链。在同一台 Xbox 确认 HDMI 回读、队列上限、显示等待和退出恢复。 |
| 保留旧的连续性测试，识别长期偏移 | [回归规则](../../tools/harness/README.md#入口与证据)还会看连续同方向的采样。至少 8 个同方向的连续有效样本覆盖 4 秒，采样间隔不超过 1 秒，每次偏移都超过 50 ms 和一帧加 10 ms，才记为持续偏移。符合这些连续性条件且每次还超过 100 ms 时，Release 回归单独报错。瞬时 250 ms 检查保留。Xbox 日志只作诊断。 |
| 电视与音响的真实结果 | 在同一输出模式下播放已验证的同步标记片，同时记录屏幕和声音，比较多次标记的中位数与分布。开播、回退、再播放分别测。用保留同步原声的采集方式并校验录制链路自身偏差。普通手机录像适合发现较大的相对差异，不能凭它断言几毫秒的绝对精度。 |
| 补偿是否影响其他功能 | 加入正负设置、归零、暂停、换轨、切 HDR、切设备、断流恢复和重新开播。核对实际丢帧、渲染间隔、音频中断、定位耗时、续播进度和字幕位置。分开报告应用内时钟、外部实测和未覆盖项。 |

若连续播放时前后相差约 1 ms，只能说这一组内部采样没有显示明显累积漂移。要定位个别对白，可重复观察同一时间点，比较同一音轨、不同片源和校准片。没有稳定方向时，保留零补偿通常比按听感反复改默认值更稳妥。
