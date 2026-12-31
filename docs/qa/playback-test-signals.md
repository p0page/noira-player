# 播放观测项逐项复核

[测试体系](playback-test-system.md) · [场景复核](playback-test-cases.md) · [原指标契约](software-playback-quality-metric-contract.md)

report 356 项，model 13 项，expected 46 项，diagnostics 47 项。同一行的字段共享观察位置和处置方式。组名与字段名用点连接。点击下列来源可核对声明。名称清单由[离线核对测试](../../tools/harness/coverage/playback-inventory.test.mjs)与源码逐项比对，避免漏项。这里统计公开指标目录、期望配置和播放事件，不把每个序列化辅助属性都称为指标。

## 原始报告

[字段目录](../../src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualitySignalCatalog.cs) · [评测器](../../src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityEvaluator.cs) · [比较器](../../src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityRunComparator.cs)。保留原有采集和条件检查。下表中“补”代表新增证据需求，不改变原有通过标准。

一次打开或一次重置计数的跳转开始一个新窗口。原始丢弃总数包含主动跳过的预滚帧。连续性只用同一快照的总数减去预滚数，缺失或倒挂时保留异常状态。时间线场景另存跳转前的 `position.preSeekDroppedVideoFrames` 与 `position.preSeekPrerollDroppedFrames`，计算媒体推进时各窗口分别扣除预滚。暂停恢复沿用同一窗口，不能把两次快照相加。跳转质量还要检查首次呈现等待、实际落点、最大呈现间隔与音视频推进。

Xbox 读取器报告的 `drops`、CSV 的 `extra_drops`、跳转对照的 `extraDrops` 和正式应用分段摘要的 `drops` 已扣除预滚，后续比较直接使用。原生性能基线从 `matrix-v2` 开始统一这个口径，旧版混合口径的基线单独保留。`matrix-v3` 采用与播放器一致的跳转缓存默认值，不与 v2 直接比较。参见[跳转缓存的对照实验](playback-tuning-experiments.md)。

<!-- inventory report -->

| 组 | 字段 | 现有含义 | 复核结论与改动设计 |
| --- | --- | --- | --- |
| `environment` | `collectorVersion` `playerCoreVersion` `sourceRevision` `buildConfiguration` | 采集器、内核、提交和构建配置 | 保留身份校验。补打包输入摘要、实验分支与参数摘要。重编同版也不能自动配成一对 |
| `execution` | `requestedSampleDurationMs` `observedSampleWallClockDurationMs` | 请求时长和单调时钟实测时长 | 保留双窗口校验。补分段实测时长、截尾原因和进度覆盖，停顿不能填满有效样本 |
| `error` | `code` `message` `operation` `exceptionType` | 错误位置和类型 | 保留打开媒体源前后的边界。代码入报告，原始消息只做本地脱敏诊断 |
| `error` | `failureClass` `failureArea` `isTerminal` `isRetriable` | 归因、终止和可重试性 | 保留首次失败与每次重试的结果。允许重试不证明已恢复 |
| `skip` | `code` `reason` `operation` `failureClass` `failureArea` `isExpected` `isRetriable` | 跳过原因和预期分类 | 保留未执行状态。即使预计跳过也不计入实测分母 |
| `runtimeMetrics` | `processWallClockMs` `processCpuTimeMs` `processCpuUtilizationRatio` | 进程时间和利用率 | 保留单位。补同窗 CPU 毫秒每秒、核数及采样范围，分离打开、播放和待机。不得推断 GPU 或耗电 |
| `runtimeMetrics` | `status` `providerStatus` `reason` `hasSnapshot` `hasPlaybackSample` | 提供方和快照是否存在 | 保留采集能力。进程样本与有效播放样本分开判定 |
| `buffers` | `playbackDemuxReadDurationMs` `playbackDemuxPacketCount` `playbackDemuxBytes` | 起播后解复用时间、包数和字节 | 保留归因。以媒体时长和有效读包数归一化，分开大码率与慢读 |
| `buffers` | `playbackTransportProvider` `playbackTransportCallEvidenceStatus` `playbackTransportReadCalls` `playbackTransportSeekCalls` `playbackTransportReadWaitMs` `playbackTransportSeekWaitMs` `playbackTransportSeekDistanceBytes` | 传输实现、调用可信度、读与跳读等待和距离 | 保留传输占比及隔离规则。不能用传输等待加解复用耗时重复计费 |
| `buffers` | `submittedAudioFrames` `queuedAudioBuffers` | 送入音频的帧数与排队缓冲数 | 保留活性。补采样率、通道、已处理样本和引擎延迟。队列长度不能代替扬声器时间 |
| `buffers` | `videoStarvedPasses` `audioStarvedPasses` | 音频、视频缺数据的循环次数 | 保留零门限适用范围。补次数、最长持续时间与首个原因。轮询频率变化会改变次数 |
| `source` | `hasDirectStreamUrl` `directStreamProtocol` `container` `bitrate` `durationTicks` | 传输和媒体形态 | 保留配对维度。服务端元数据和实际打开输入各自取证，分清直放、重封装与转码 |
| `source` | `containerStartTimeTicks` `videoStreamStartTimeTicks` | 容器和视频起点 | 保留时间轴原点。补首个有效音频时间戳，不把媒体偏置算成显示延迟 |
| `source` | `videoMetadataProvider` `videoMetadataStatus` `codec` `width` `height` `frameRate` | 元数据来源、编码、尺寸和标称帧率 | 保留打开媒体源后的校验。补实际 PTS 序列、可变帧率标志、B 帧和解码设备 |
| `source` | `hasChapterMetadata` `chapterCount` `chapters.name` `chapters.startPositionTicks` `chapters.imageTag` | 章节存在性、数量与明细 | 保留缺失、空集与有章节的区分。章节跳转单独做落点和恢复检查 |
| `source` | `videoRange` `colorPrimaries` `colorTransfer` `colorSpace` | 源的范围、原色、转换曲线和矩阵 | 保留输入证据。与实际输出颜色独立分层，无法据此确认电视切换 |
| `source` | `hdrKind` `hdrPlaybackStrategy` `isHdr` `isDirectPlayable` `isDolbyVision` `dolbyVisionProfile` `dolbyVisionCompatibilityId` `hasHdr10BaseLayer` `hasHlgBaseLayer` | HDR 识别、直放能力与杜比视界配置 | 保留 DV5、DV8 基础层、映射和不支持的区别。补实际路径，不能把 DV8 回退当成原生 DV 输出 |
| `startup` | `commandReceivedAt` `playbackStartedAt` `startupDurationMs` | 命令、起播时间戳与总耗时 | 保留启动上限。补请求到首音、首个成功提交、首个配对显示和恢复稳定，分开冷暖启动 |
| `startup` | `stage.native.open.component.ffmpeg.open-input.transportProvider` `stage.native.open.component.ffmpeg.open-input.transportCallEvidenceStatus` `stage.native.open.component.ffmpeg.open-input.transportReadCalls` `stage.native.open.component.ffmpeg.open-input.transportSeekCalls` `stage.native.open.component.ffmpeg.open-input.transportReadWaitMs` `stage.native.open.component.ffmpeg.open-input.transportSeekWaitMs` `stage.native.open.component.ffmpeg.open-input.transportSeekDistanceBytes` | 打开输入的阻塞 | 保留握手与读取。缺调用证据不能用打开总耗时推断网络慢。仅用实测调用做归因 |
| `startup` | `stage.native.open.component.ffmpeg.find-stream-info.transportProvider` `stage.native.open.component.ffmpeg.find-stream-info.transportCallEvidenceStatus` `stage.native.open.component.ffmpeg.find-stream-info.transportReadCalls` `stage.native.open.component.ffmpeg.find-stream-info.transportSeekCalls` `stage.native.open.component.ffmpeg.find-stream-info.transportReadWaitMs` `stage.native.open.component.ffmpeg.find-stream-info.transportSeekWaitMs` `stage.native.open.component.ffmpeg.find-stream-info.transportSeekDistanceBytes` | 探测流信息的读取 | 保留探测读放大，分离读取等待与解析。仅用实测调用做归因 |
| `startup` | `stage.native.open.component.native.startup-seek.transportProvider` `stage.native.open.component.native.startup-seek.transportCallEvidenceStatus` `stage.native.open.component.native.startup-seek.transportReadCalls` `stage.native.open.component.native.startup-seek.transportSeekCalls` `stage.native.open.component.native.startup-seek.transportReadWaitMs` `stage.native.open.component.native.startup-seek.transportSeekWaitMs` `stage.native.open.component.native.startup-seek.transportSeekDistanceBytes` | 启动定位的读取和跳读 | 保留深续播与从头播放的不同路径。仅用实测调用做归因 |
| `startup` | `stage.native.open.component.native.first-frame.demux-read.transportProvider` `stage.native.open.component.native.first-frame.demux-read.transportCallEvidenceStatus` `stage.native.open.component.native.first-frame.demux-read.transportReadCalls` `stage.native.open.component.native.first-frame.demux-read.transportSeekCalls` `stage.native.open.component.native.first-frame.demux-read.transportReadWaitMs` `stage.native.open.component.native.first-frame.demux-read.transportSeekWaitMs` `stage.native.open.component.native.first-frame.demux-read.transportSeekDistanceBytes` | 首帧前读入 | 保留等待证据。与首帧后的累计量分界，不把显示切换耗时归给读取。仅用实测调用做归因 |
| `interaction` | `scenario` `attempted` `playbackFailed` | 执行意图和是否失败 | 保留单主动场景与真实调用。补每个操作独立编号及新一代首帧 |
| `interaction` | `requestedPauseDurationMs` `actualPauseDurationMs` | 请求和实际暂停时长 | 保留最小时长及暂停期间时钟冻结。恢复后另验两路推进 |
| `interaction` | `packetCacheHit` `packetCacheEnabled` `packetCachePacketCount` `packetCacheBytes` `packetCacheWindowDurationTicks` | 切轨时可用缓存和命中 | 保留实际目标流命中。补缓存代价与未命中回退 |
| `interaction` | `recoveryDurationMs` `cueRenderDurationMs` | 恢复与字幕绘制耗时 | 保留首个可观察结果。补首个正确目标轨的声音或字幕与连续稳定窗口 |
| `interaction` | `operationDurationMs` `lockWaitDurationMs` `executionDurationMs` `quiesceDurationMs` `seekDurationMs` `decoderOpenDurationMs` `rendererOpenDurationMs` | 锁、静默、定位及重开耗时 | 保留各阶段。嵌套耗时不能直接相加，区分调用返回与完成 |
| `interaction` | `positionBeforeTicks` `positionAfterTicks` `positionDeltaTicks` | 操作前后位置和变化 | 保留差值自洽。补前后同一媒体原点与实际操作目标 |
| `interaction` | `decodedVideoFramesBefore` `decodedVideoFramesAfter` `decodedVideoFrameDelta` `renderedVideoFramesBefore` `renderedVideoFramesAfter` `submittedAudioFrameDelta` `renderedVideoFrameDelta` `subtitleCueRenderCountDelta` | 解码、提交、音频及字幕的操作前后进展 | 保留计数一致性。补跨代计数重置标志，提交不等于显示或听到 |
| `lifecycle` | `error` `skip` | 失败和跳过事件 | 保留事件次序与首次失败。补用户重试和自动恢复的来源 |
| `lifecycle` | `audio-switch` `subtitle-switch` `subtitle-off` | 选轨与关字幕事件 | 保留目标轨与动作。确认新内容出现和旧内容清除 |
| `lifecycle` | `load` `play` `pause` `resume` `seek` `stop` `endOfStream` | 会话及播放状态转移 | 保留自然完成、主动停止与暂停的差异。补每次动作的分段边界，检查停止后还原显示模式 |
| `position` | `preSeekPositionTicks` `seekPacketCacheMaxBytes` `seekPacketCacheMaxPackets` `seekPacketCacheMaxDurationTicks` | 跳转前位置和原生实际预算 | 用跳转前位置判断方向。预算与实际回放的字节数、包数和时间跨度分开记录 |
| `position` | `seekDemuxTargetTicks` `seekPacketCacheEnabled` `seekPacketCacheHit` `seekPacketCachePacketCount` `seekPacketCacheBytes` `seekPacketCacheWindowDurationTicks` `seekFallbackReason` | 解复用目标、缓存和回退 | 保留命中与真实重定位。缓存命中时目标哨兵值不能解释成负误差 |
| `position` | `seekOperationDurationMs` `seekRecoveryDurationMs` | 调用返回与新一代首帧成功提交 | 保留两条耗时。补首个直接显示和连续恢复。没有首帧则恢复未知 |
| `position` | `seekLockWaitDurationMs` `seekExecutionDurationMs` `seekQuiesceDurationMs` `seekReplayPreparationDurationMs` `seekStateResetDurationMs` `seekMediaRepositionDurationMs` `seekDependentDecoderFlushDurationMs` `seekPrerollRenderDurationMs` `seekWorkerRestartDurationMs` | 定位各阶段的墙钟开销 | 保留锁、静默、回放、重置、定位、解码清理、预卷、重启的分解。定位前后的丢帧计数另存 |
| `position` | `requestedStartPositionTicks` `seekTargetPositionTicks` `actualPositionTicks` `firstPresentedPositionTicks` `postSeekPositionTicks` `postSeekAdvanced` `seekPositionErrorMs` | 起点、请求、首帧、落点、误差与后续推进 | 保留绝对目标检查。误差小也可能随后丢帧，补首半秒、次半秒和稳定后对照 |
| `tracks` | `videoTrackCount` `audioTrackCount` `subtitleTrackCount` `selectedVideoStreamIndex` `selectedAudioStreamIndex` `selectedSubtitleStreamIndex` `isSubtitleDisabled` | 轨道数量、选中索引和关闭状态 | 保留无音轨与未知音轨的区分。无声信号、静音编码与没有音轨是三种情况 |
| `tracks` | `subtitleDecodedCueCount` `subtitleCueRenderCount` `subtitles.index` `subtitles.codec` `subtitles.language` `subtitles.displayTitle` `subtitles.isExternal` `subtitles.isDefault` `subtitles.isForced` | 字幕解码、绘制与轨道信息 | 保留目标轨、cue 解码与实际绘制。补暂停、跳转后首 cue 和旧内容残留 |
| `tracks` | `video.index` `video.codec` `video.language` `video.displayTitle` `video.isExternal` `video.isDefault` `video.isForced` `video.realFrameRate` `video.averageFrameRate` | 视频轨及实测和平均帧率元数据 | 保留多轨身份。帧率不可靠时回到实际时间戳，不强算固定节奏 |
| `tracks` | `audio.index` `audio.codec` `audio.language` `audio.channelLayout` `audio.channels` `audio.displayTitle` `audio.isExternal` `audio.isDefault` `audio.isForced` | 音轨、声道与默认选择 | 保留语言、声道和流身份。补实际解码输出、设备路由与是否直通 |
| `timing` | `renderedVideoFrames` `hardwareDecodedVideoFrames` `softwareDecodedVideoFrames` | 解码路径和呈现计数 | 解码数可含预滚，连续性比例以呈现帧与非预滚丢帧为准 |
| `timing` | `droppedVideoFrames` `seekPrerollDroppedFrames` `nonPrerollDroppedFrames` | 本窗口丢弃总数、预滚数及两者之差 | 保留两个原始计数。缺项或预滚数超过总数时差值为空，不能当作零丢帧 |
| `timing` | `expectedFrameDurationMs` `framePacingSourceFrameRate` `lateFrameDropToleranceMs` | 调度帧率、帧时长与丢帧容差 | 保留调度参数。不能把允许丢帧的迟到量当成音画同步预算 |
| `timing` | `renderIntervalOverExpected2MsCount` `renderIntervalOverExpected4MsCount` `renderIntervalUnderExpected2MsCount` `renderIntervalUnderExpected4MsCount` | 相对期望间隔过长或过短 2 和 4 ms 的次数 | 保留诊断。分数刷新比可能天然有长短交替，补基于实际刷新序列的检查 |
| `timing` | `renderIntervalAfterAudioAheadWaitSampleCount` `renderIntervalAfterAudioAheadWaitMsP95` `renderIntervalAfterAudioAheadWaitMsP99` `renderIntervalAfterAudioAheadWaitMsMax` | 等音频后相邻提交间隔 | 保留等待路径分解。分母包含该类样本数，避免低占比拖尾被抹平 |
| `timing` | `audioAheadWaitEndToPresentSampleCount` `audioAheadWaitEndToPresentMsP50` `audioAheadWaitEndToPresentMsP95` `audioAheadWaitEndToPresentMsP99` `audioAheadWaitEndToPresentMsMax` | 结束等待到提交的开销 | 保留定位余量和抖动。另测到显示的时间，禁止加总两个分位数 |
| `timing` | `renderIntervalAfterNonAudioWaitSampleCount` `renderIntervalAfterNonAudioWaitMsP95` `renderIntervalAfterNonAudioWaitMsP99` `renderIntervalAfterNonAudioWaitMsMax` | 其他等待路径的相邻提交间隔 | 保留与等音频路径的对照，区分等待与调度器唤醒误差 |
| `timing` | `renderIntervalMsP05` `minFrameGapMs` `maxFrameGapMs` `renderIntervalSampleCount` `renderIntervalMsP95` `renderIntervalMsP99` | 提交间隔的短尾、长尾、极值和数量 | 保留速度和卡顿保护。补提交顺序、刷新间隔与缺测数。相同 P99 可能对应完全不同的交替节奏 |
| `timing` | `presentDurationMsP50` `presentDurationMsP95` `presentDurationMsP99` `presentDurationMsMax` | 单次 Present 调用耗时分布 | 保留阻塞诊断。分开统计相邻返回间隔和返回到显示，单列跳转首半秒最长阻塞 |
| `timing` | `videoDecodeDurationMsP50` `videoDecodeDurationMsP95` `videoDecodeDurationMsP99` `videoDecodeDurationMsMax` | 解码阶段耗时 | 保留阶段分位数与极值。按设备路径、帧类型与分辨率分组 |
| `timing` | `videoDecodeDeviceMode` `videoDecodeSynchronizationMode` `videoDecodeWorkerActive` `videoDecodeQueueCapacity` `videoDecodeQueueMaxDepth` `videoDecodeQueueProducerWaitCount` | 解码设备、同步与工作队列 | 保留并发和生产者等待。解码队列深度与显示队列上限分开记录 |
| `timing` | `videoDecoderSendPacketEagainCount` `videoDecoderDoubleEagainRetryCount` `videoDecoderDoubleEagainRecoveryCount` `videoDecoderDoubleEagainExhaustedCount` | 送包、重试、恢复、耗尽 | 保留四个显式计数及相互约束，耗尽仍失败。补关联停顿前最后一次恢复 |
| `timing` | `videoDecodePacketReadDurationMsP50` `videoDecodePacketReadDurationMsP95` `videoDecodeSendPacketDurationMsP50` `videoDecodeSendPacketDurationMsP95` `videoDecodeReceiveFrameDurationMsP50` `videoDecodeReceiveFrameDurationMsP95` `videoDecodeFrameMaterializeDurationMsP50` `videoDecodeFrameMaterializeDurationMsP95` | 读包、送包、取帧和帧物化耗时 | 保留 CPU 时间定位。阶段可能并行，不用分位数之和解释总耗时 |
| `timing` | `videoRenderDurationMsP50` `videoRenderDurationMsP95` `videoRenderDurationMsP99` `videoRenderDurationMsMax` | 视频渲染耗时 | 保留与解码、等待及 Present 各自的边界。补每轮总工作量和帧数 |
| `timing` | `videoRenderDirectCopyFrameCount` `videoRenderVideoProcessorFrameCount` `videoRenderBgraFrameCount` `videoRenderPostProcessFrameCount` | 直拷、视频处理、BGRA 和后处理路径 | 保留路径构成。比较性能前检查路径是否变更，后处理可能和前序步骤同时发生 |
| `timing` | `videoProcessorSetupCpuSampleCount` `videoProcessorSetupCpuDurationMsP50` `videoProcessorSetupCpuDurationMsP95` `videoProcessorSetupCpuDurationMsP99` `videoProcessorSetupCpuDurationMsMax` | 准备的 CPU 样本数及耗时分布 | 保留分阶段诊断。零个样本不推断耗时为零，CPU 端调用时间不能代表 GPU 执行时长 |
| `timing` | `videoProcessorViewTargetCpuSampleCount` `videoProcessorViewTargetCpuDurationMsP50` `videoProcessorViewTargetCpuDurationMsP95` `videoProcessorViewTargetCpuDurationMsP99` `videoProcessorViewTargetCpuDurationMsMax` | 视图与目标的 CPU 样本数及耗时分布 | 保留分阶段诊断。零个样本不推断耗时为零，CPU 端调用时间不能代表 GPU 执行时长 |
| `timing` | `videoProcessorClearCpuSampleCount` `videoProcessorClearCpuDurationMsP50` `videoProcessorClearCpuDurationMsP95` `videoProcessorClearCpuDurationMsP99` `videoProcessorClearCpuDurationMsMax` | 清理的 CPU 样本数及耗时分布 | 保留分阶段诊断。零个样本不推断耗时为零，CPU 端调用时间不能代表 GPU 执行时长 |
| `timing` | `videoProcessorBltCpuSampleCount` `videoProcessorBltCpuDurationMsP50` `videoProcessorBltCpuDurationMsP95` `videoProcessorBltCpuDurationMsP99` `videoProcessorBltCpuDurationMsMax` | 视频处理调用的 CPU 样本数及耗时分布 | 保留分阶段诊断。零个样本不推断耗时为零，CPU 端调用时间不能代表 GPU 执行时长 |
| `timing` | `videoProcessorPostProcessCpuSampleCount` `videoProcessorPostProcessCpuDurationMsP50` `videoProcessorPostProcessCpuDurationMsP95` `videoProcessorPostProcessCpuDurationMsP99` `videoProcessorPostProcessCpuDurationMsMax` | 后处理的 CPU 样本数及耗时分布 | 保留分阶段诊断。零个样本不推断耗时为零，CPU 端调用时间不能代表 GPU 执行时长 |
| `timing` | `audioAheadWaitDurationMsP50` `audioAheadWaitDurationMsP95` `audioAheadWaitDurationMsP99` `audioAheadWaitDurationMsMax` `audioAheadWaitTargetMsP50` `audioAheadWaitTargetMsP95` `audioAheadWaitTargetMsP99` `audioAheadWaitTargetMsMax` | 整段等待时长和目标 | 保留等待开销。补目标刷新时刻与实际唤醒，按相同调度策略比较 |
| `timing` | `audioAheadWaitOversleepMsP50` `audioAheadWaitOversleepMsP95` `audioAheadWaitOversleepMsP99` `audioAheadWaitOversleepMsMax` `audioAheadWaitFinalDeltaAbsMsP50` `audioAheadWaitFinalDeltaAbsMsP95` `audioAheadWaitFinalDeltaAbsMsP99` `audioAheadWaitFinalDeltaAbsMsMax` | 整段超睡和结束时的绝对误差 | 保留等待精度。绝对值没有方向，补带符号偏差 |
| `timing` | `audioAheadWaitEpisodeCount` `audioAheadWaitPassesPerEpisodeP50` `audioAheadWaitPassesPerEpisodeP95` `audioAheadWaitPassesPerEpisodeP99` `audioAheadWaitPassesPerEpisodeMax` | 完整等待次数和每次内的轮询数 | 保留频次与分母。补单位视频秒的唤醒次数和 CPU |
| `timing` | `audioAheadWaitPassDurationMsP50` `audioAheadWaitPassDurationMsP95` `audioAheadWaitPassDurationMsP99` `audioAheadWaitPassDurationMsMax` `audioAheadWaitPassTargetMsP50` `audioAheadWaitPassTargetMsP95` `audioAheadWaitPassTargetMsP99` `audioAheadWaitPassTargetMsMax` `audioAheadWaitPassOversleepMsP50` `audioAheadWaitPassOversleepMsP95` `audioAheadWaitPassOversleepMsP99` `audioAheadWaitPassOversleepMsMax` | 单次等待的实际、目标及超睡分布 | 保留单轮诊断，不与完整等待相加。减少睡眠不自动等于更省 CPU |
| `timing` | `videoAheadWaitCount` `audioAheadWaitCount` `videoClockWaitCount` | 视频、音频与视频时钟等候次数 | 保留路径指示，按帧和墙钟归一化。次数不能单独判断卡顿 |
| `sync` | `audioClockTicks` `videoPositionTicks` | 快照时钟原值，100 ns 一刻度 | 保留。补同次采样关联和方向规范，快照不能说明已在屏幕显示哪帧 |
| `sync` | `audioVideoDriftMsP50` `audioVideoDriftMsP95` `audioVideoDriftMsP99` `audioVideoDriftMsMax` | 提交前音视频绝对差分布 | 保留原生直方图和原 P95 上限。另报有符号决策差、同帧显示估计、波动与漂移，分清统计窗口 |
| `readRecovery` | `lastReadErrorCode` `fatalReadErrorCode` | 最近一次和终止读错码 | 保留首次原因与最终状态。已恢复仍记录瞬时错误，不能吞掉失败 |
| `readRecovery` | `readErrorCount` `readRetryCount` `readRecoveryCount` `maxConsecutiveReadErrors` `lastReadRecoveryDurationMs` | 读错、重试、恢复、连续错误和时长 | 保留预算。补恢复后持续声画、同步回稳和重试前后 HDMI 状态 |
| `colorPipeline` | `expectationProfile` `actualHdrOutput` `forceSdrOutput` | 目标、实际输出与强制 SDR | 保留实际分组。补模式进入、保持、恢复及补偿所属档 |
| `colorPipeline` | `swapChainFormat` `swapChainColorSpace` `isTenBitSwapChain` `dxgiInput` `dxgiOutput` `conversionStatus` `isVideoProcessorColorSpaceValidated` | 交换链格式、位深、DXGI 输入输出与转换证据 | 保留色彩验证。不能证明电视最终模式、延迟和亮度 |
| `display` | `hdrStatus` | 系统报告的 HDR 状态 | 保留状态序列。与源格式和实际交换链交叉核对 |
| `display` | `refreshRateHz` | 报告的刷新率 | 保留模式兼容检查。离屏值、开播模式回读和帧反馈实测值分别标来源 |

<!-- /inventory -->

## 分析器导出信号

[派生逻辑](../../src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityReportAnalyzer.cs)。派生量依赖原始字段，不增加独立样本。

<!-- inventory model -->

| 组 | 字段 | 现有含义 | 复核结论与改动设计 |
| --- | --- | --- | --- |
| `sample` | `status` | 观察窗口状态 | 保留。覆盖不足时不能给出稳定性通过结论 |
| `cadence` | `clockSpeedAdjustmentPercent` `isFractionalCadence` | 倍率及理论时钟速度修正 | 保留模式解释，未测量实际帧序列或是否真的调速 |
| `sync` | `clockDeltaMs` `driftDirection` | 单点视频减音频及其方向 | 保留原符号。统一看板改为声音领先为正，须先取反，不能再对已有音频减视频的值取反 |
| `framePacing` | `renderIntervalP95FrameRatio` `renderIntervalP99FrameRatio` `maxFrameGapFrameRatio` `lateFrameDropToleranceFrameRatio` | 间隔和丢帧容差相对一帧的比值 | 保留跨帧率参考。只比较同类提交间隔，不能据此判断分数刷新比的顺序 |
| `framePacing` | `renderIntervalP95ExpectedErrorMs` `renderIntervalP99ExpectedErrorMs` `maxFrameGapExpectedErrorMs` | 提交间隔与期望的差值 | 保留诊断。用有序刷新间隔判断交替，不将自然长短帧视作重复故障 |
| `framePacing` | `droppedVideoFramePercent` | 非预滚丢帧数 × 100 ÷（呈现帧数 + 非预滚丢帧数） | 只统计本窗口。分母为零或计数异常时留空 |
| `framePacing` | `dropCounterStatus` | 丢帧计数有效、缺失或倒挂 | 只有有效计数能参与丢帧比较与调参 |

<!-- /inventory -->

## 配置与适用范围

[期望字段](../../src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityExpected.cs) · [默认值工厂](../../src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityExpectedFactory.cs)。下列默认值仅适用于调用此工厂的路径。清单可独立定义期望，每轮要回显真正参与判定的值和来源。

<!-- inventory expected -->

| 组 | 字段 | 现有含义 | 复核结论与改动设计 |
| --- | --- | --- | --- |
| `Expected` | `Codec` `Width` `Height` `FrameRate` | 输入编码、尺寸与帧率 | 保留与实际打开的媒体源匹配。帧率允许误差 0.01 fps，不代替刷新率检查 |
| `Expected` | `HdrKind` `VideoRange` `ColorPrimaries` `ColorTransfer` `ColorSpace` `HdrPlaybackStrategy` `IsHdr` `IsDirectPlayable` `IsDolbyVision` `DolbyVisionProfile` `DolbyVisionCompatibilityId` `HasHdr10BaseLayer` `HasHlgBaseLayer` | 源形态及 HDR 能力声明 | 保留。按实际源与输出分别分类，无法直接定位延迟归属 |
| `Expected` | `HdrOutput` `DxgiInput` `DxgiOutput` `SdrDisplayFallback` `RequireValidatedConversion` | 主输出及回退要求 | 保留主路径与仅在适用时生效的回退，转换验证默认开启 |
| `Expected` | `MaxStartupDurationMs` `MaxInteractionRecoveryDurationMs` | 启动和交互恢复上限 | 保留显式预算。工厂未统一设置，不允许用未配置当合格 |
| `Expected` | `MinRenderedVideoFrames` | 帧率可用时默认至少向上取整的五秒帧数 | 保留，另查实际墙钟和媒体推进量，不把最少帧数当作稳定时长 |
| `Expected` | `MaxDroppedFrames` `MaxVideoStarvedPasses` `MaxAudioStarvedPasses` | 默认非预滚丢帧、视频及音频缺数上限均为零 | 保留。确认纯视频后才排除音频项 |
| `Expected` | `MaxFrameGapMs` `MaxRenderIntervalMsP95` `MaxRenderIntervalMsP99` | 默认最大间隔、P95、P99 分别为 2.5、1.25、2 帧 | 保留原判定及适用的最小 P95 约束。增加真正显示的帧序列检查 |
| `Expected` | `MaxAudioVideoDriftMsP95` | 默认提交前绝对差 P95 上限 40 ms | 保留历史判定，独立测试提前调度对该量的影响。不得直接移作输出误差门限 |
| `Expected` | `MaxSeekPositionErrorMs` `MaxSeekRecoveryDurationMs` | 落点误差和恢复耗时 | 保留每条用例约定。另报首帧后的过冲、丢帧与回稳 |
| `Expected` | `ReadRecovery` | 可选读恢复期望 | 保留故障注入和真实恢复证据，两者缺一不能确认重试有效 |
| `Expected` | `RequireMatchedDisplayRefreshRate` | 帧率可用时工厂要求显示倍率匹配 | 保留倍率与容差。精确交替只在实际符合的模式上启用 |
| `ColorExpected` | `HdrOutput` `DxgiInputAnyOf` `DxgiOutput` `IsTenBitSwapChain` `RequireValidatedConversion` `RequiredConversionStatus` | 可接受的回退输入、输出、位深和转换状态 | 保留输入集合与转换状态，不因降级 SDR 自动通过 HDR |
| `ReadRecoveryExpected` | `Required` `MinReadErrors` `MinRecoveries` `MaxRetries` | 是否要求、最小错误及恢复数、最大重试数默认 10 | 保留故障计数上限。恢复次数单独无法证明连续播放或同步 |

<!-- /inventory -->

## Release 播放事件

[事件契约](../../contracts/playback-diagnostics.json) · [Release 解析](../../tools/harness/release-evidence.mjs) · [Xbox 分段](../../tools/harness/integration/xbox-sync.mjs)。保留事件名和参数顺序。身份关联使用同一次启动、进程、打开序号和单调序列。日志归档前去除账号、媒体和线路的可识别值。

<!-- inventory diagnostics -->

| 事件 | 参数 | 现有含义 | 复核结论与改动设计 |
| --- | --- | --- | --- |
| `launch` | `packageVersion` | 启动包版本 | 补构建和二进制摘要，版本号不能独立验证构建 |
| `system-suspending` | 无 | 系统挂起 | 分段。后台驻留不等同于用户观看，唤醒后重新验证输出模式 |
| `session` | `serverHash` `userHash` | 会话存在性和身份 | 保留身份隔离。仅对照绑定，不将哈希写入共享结果 |
| `session-missing` | 无 | 会话存在性和身份 | 保留身份隔离。仅对照绑定，不将哈希写入共享结果 |
| `open` | `serverHash` `userHash` `itemHash` `sourceHash` `startPositionTicks` `audioIndexOrMinusOne` `subtitleIndexOrMinusOne` | 打开目标和选轨参数 | 保留关联。另记实际打开的媒体、失败阶段和输出回读 |
| `route-check` | `serverHash` | 切线验证、提交和回滚 | 保留顺序。切线前后各取证，不能跨线路累计偏差 |
| `route-commit` | `serverHash` | 切线验证、提交和回滚 | 保留顺序。切线前后各取证，不能跨线路累计偏差 |
| `route-rollback` | 无 | 切线验证、提交和回滚 | 保留顺序。切线前后各取证，不能跨线路累计偏差 |
| `version-switch` | 无 | 切换版本与还原 | 分段。重新核对轨道、实际输出、缓存和用户补偿 |
| `version-restore` | 无 | 切换版本与还原 | 分段。重新核对轨道、实际输出、缓存和用户补偿 |
| `playback-ended` | 无 | 播放结束或故障分类 | 保留首次结果。补退出原因和出错时最后有效显示，不能和手动停止混用 |
| `playback-failed` | `timeoutReadOrOther` | 播放结束或故障分类 | 保留首次结果。补退出原因和出错时最后有效显示，不能和手动停止混用 |
| `retry-begin` | 无 | 重试请求与重开 | 保留两阶段。补动作来源、同源 HDR 保持、首帧和第二次操作证据 |
| `retry-open` | 无 | 重试请求与重开 | 保留两阶段。补动作来源、同源 HDR 保持、首帧和第二次操作证据 |
| `view-unloading` | 无 | 视图卸载与停止边界 | 保留顺序。检查线程清理和最终模式还原 |
| `engine-stop-begin` | 无 | 视图卸载与停止边界 | 保留顺序。检查线程清理和最终模式还原 |
| `engine-stop-end` | 无 | 视图卸载与停止边界 | 保留顺序。检查线程清理和最终模式还原 |
| `teardown-failed` | 无 | 异常、未完成的返回或打开失败 | 按事件定性，等待返回需要后续闭环，不能推定应用已崩溃或正常退出 |
| `return-pending` | 无 | 异常、未完成的返回或打开失败 | 按事件定性，等待返回需要后续闭环，不能推定应用已崩溃或正常退出 |
| `webview-failed` | 无 | 异常、未完成的返回或打开失败 | 按事件定性，等待返回需要后续闭环，不能推定应用已崩溃或正常退出 |
| `app-unhandled` | `hresultHexOrUnknown` | 异常、未完成的返回或打开失败 | 按事件定性，等待返回需要后续闭环，不能推定应用已崩溃或正常退出 |
| `open-failed` | 无 | 异常、未完成的返回或打开失败 | 按事件定性，等待返回需要后续闭环，不能推定应用已崩溃或正常退出 |
| `dv5-disabled` | 无 | DV5 被关闭、缺能力或转换失败 | 保留三种原因，排除把不支持误判为成功 HDR |
| `dv5-extension-unavailable` | 无 | DV5 被关闭、缺能力或转换失败 | 保留三种原因，排除把不支持误判为成功 HDR |
| `dv5-conversion-failed` | 无 | DV5 被关闭、缺能力或转换失败 | 保留三种原因，排除把不支持误判为成功 HDR |
| `rgb-shader-scale` | 无 | RGB 着色器路径 | 保留路径证据。须结合色彩和实际模式，不证明最终面板亮度 |
| `stop-report` | `acceptedOrFailed` | 停播回执、已返回或转至下一次打开 | 保留关联。服务端回读单独验证，不用回执推断进度一致 |
| `returned` | 无 | 停播回执、已返回或转至下一次打开 | 保留关联。服务端回读单独验证，不用回执推断进度一致 |
| `stop-continued` | `nextOpenId` | 停播回执、已返回或转至下一次打开 | 保留关联。服务端回读单独验证，不用回执推断进度一致 |
| `paused` | `positionTicks` | 暂停或恢复位置 | 保留媒体时钟。补停住期间状态和恢复后首个稳定窗口 |
| `resume` | `positionTicks` | 暂停或恢复位置 | 保留媒体时钟。补停住期间状态和恢复后首个稳定窗口 |
| `seek-origin` | `positionTicks` | 跳转原点、开始和操作结束 | 保留目标换算与调用时长。结束事件不等于画面已显示 |
| `seek-start` | `positionTicks` | 跳转原点、开始和操作结束 | 保留目标换算与调用时长。结束事件不等于画面已显示 |
| `seek-complete` | 无 | 跳转原点、开始和操作结束 | 保留目标换算与调用时长。结束事件不等于画面已显示 |
| `audio-switch` | `audioIndexOrMinusOne` | 切轨动作 | 补首个新轨声音或字幕、首帧与新一段的同步 |
| `subtitle-switch` | `subtitleIndexOrMinusOne` | 切轨动作 | 补首个新轨声音或字幕、首帧与新一段的同步 |
| `av-offset` | `appliedAudioDelayTicks` | 实际生效的有符号补偿刻度 | 只关联同次采样，逐点修正一次。滑动中另列，不能拿最终设置补写整段 |
| `presentation` | `generation` `queueLimit` `submitted` `matched` `estimated` `windowMatched` `windowEstimated` `refreshHz` `returnToDisplayMs` `decisionToDisplayMs` `engineMs` `outputLeadMs` | 同帧配对的累计数、近期窗口以及设备时间估计 | 保留世代、上限、回读刷新、从决策和返回到显示的耗时以及引擎延迟。按新增配对计覆盖，滚动统计不可相加或重建逐帧顺序 |
| `cadence` | `generation` `submitted` `possible` `settled` `checked` `irregular` `conflicts` `breaks` `pairsSettled` `pairConflicts` `singleRefresh` `twoRefresh` `threeRefresh` `overThree` | 同代提交的三帧窗口、有效性、异常和时间轴断点，以及相邻显示的 1、2、3、4 刷以上次数与冲突 | 只对确认的 23.976 fps 与 59.94 Hz 组合判读。已提交和已结算分开，忽略跨代差值。冲突算缺测，不能凭缺测判为正常 |
| `output-mode` | `refreshHz` | 输出模式刷新率 | 保留与显示反馈交叉检查。记录切换前、过程中和退出后的回读 |
| `metrics` | `renderedVideoFrames` `submittedAudioFrames` `audioClockTicks` | 呈现数、已提交音频帧与音频位置 | 保留配对。音频帧为提交量，不能代替音频时钟 |
| `memory` | `bytes` `limit` | 应用占用和预算 | 保留峰值和预算比例。补长播趋势、换源后回落和样本覆盖 |
| `quality` | `videoPositionTicks` `droppedVideoFrames` `seekPrerollDroppedFrames` `hardwareFrames` `softwareFrames` `maxGapMs` `renderP99Ms` `audioStarved` `videoStarved` `state` | 视频位置、掉帧、预卷、软硬解、间隔、饥饿和状态 | 保留分段增量。定位会清零部分计数，暂停后不能重复累计。分别报首半秒、稳定段和整轮 |
| `stream` | `codec` `dimensions` `rate` `range=` `primaries=` `transfer=` `dv=` `profile=` `compatibility=` `hdr10base=` | 输入编码、尺寸、帧率与色彩信息 | 保留与已固定片源的核对。补轨道、帧结构与真实压缩包对照 |
| `display` | `status=` `available=` `active=` `tenBit=` `format=` `swap=` `input=` `output=` `validated=` | 能力、当前模式、位深、交换链和转换状态 | 保留源与输出的交叉核验。系统激活不等于测量了外部影音端 |
| `landing` | `target=` `first=` `recovery=` `driftP99=` | 目标、首帧、恢复耗时和旧漂移 P99 | 保留落点。补首帧后连续性和带符号估计，旧分位数不代表全段 |
| `seek-timing` | `hit=` `window=` `lock=` `quiesce=` `reposition=` `preroll=` `execution=` | 命中、窗口与耗时分解 | 保留缓存和锁等待归因。首帧之后的恢复仍需独立计时 |

<!-- /inventory -->
