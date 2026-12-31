# 播放测试场景逐项复核

[测试体系](playback-test-system.md) · [观测项](playback-test-signals.md) · [实际执行入口](../../tools/harness/README.md)

每行给出现有检查的能力边界和后续处置。复核粒度是可运行场景、清单条目及测试文件。一个测试文件内的断言没有当作独立的设备实验。表内“补”代表设计要求，实际接入范围见[实施状态](playback-test-system.md)。本表不声称此次重跑了真实片库或所有商店流程。

## 测试入口与共用尝试

按[选择规则](../../tools/harness/policy.mjs)和[运行器](../../tools/harness/suites.mjs)核对完整 QA、单独启动的调试夹具和本地 Emby。共用一次真实操作的检查分项判定，统计重复次数时只计一次。

<!-- inventory plan -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `core-dotnet` | Core 全量、手柄回放、会话隔离和播放事件 | 保留。补诊断事件顺序、世代、时钟方向与零值存在性 |
| `core-units` | 原生单测和播放工具回执 | 保留文件全覆盖。补真实刷新时间戳回放，不能证明电视输出 |
| `core-tools` | 脚本与商店身份自测 | 保留。检测器测试由公共前置步骤运行，不能把脚本数量当实机轮次 |
| `web-types` | Web 静态类型 | 保留共享契约检查，独立于实时播放质量 |
| `focus-logic` | Web 导航逻辑和回放 | 保留。补打开补偿滑条、取消和当前档位回显 |
| `focus-native` | 原生输入策略与回放 | 保留。检查长按、释放，禁止一次调整重复提交 |
| `focus-web` | 浏览器焦点和热切页 | 保留键盘与模拟宿主边界。热切页性能单测，不代替 Xbox 输入 |
| `auth-layout` | 登录布局和键盘遮挡 | 保留界面检查，不加入播放评分 |
| `private-scan` | 本地隐私扫描 | 保留。新增证据仅含必要数值，身份摘要亦不外发 |
| `routes-bridge` | 回环会话、冲突、过期与切换 | 保留，检查旧连接的事件不能进入新会话 |
| `routes-live` | 真实协议与媒体库 | 保留显式 QA 要求。不能用登录成功推断音画正常 |
| `routes-ui` | 实际应用切换、持久化、重启和恢复 | 保留，按账号及线路核对，避免中断使用者登录 |
| `playback-route` | SDR 续播后往返切线与外部输出 | 分方向记录新时钟与显示证据，回滚也要分段。短窗口只能判活性 |
| `detail-play-return` | 详情进入、播放、返回与焦点 | 保留正常用户路径。补停播回执、恢复显示模式和退出后无残留 |
| `marked-av` | 编号视频和标记音调的独立观察 | 保留独立观察。关联同段输出估计核对符号和变化量，两个方法的采样位置不同 |
| `pause` | 暂停时钟与恢复位置 | 保留暂停约束。恢复后重建观测窗口，检查首帧和持续同步 |
| `seek` | 三次方向键合并、首帧和绝对落点 | 保留。补最初 0.5 秒、次半秒和 1 秒后稳定段，不能只看落点 |
| `hdr` | 本地 PQ、实际转换路径与合成器标记 | 保留真实颜色验证。补同压缩包 SDR 对照，记录切换前后和实际刷新 |
| `subtitle` | 选择、显示与关闭 | 保留旧 cue 清除，检查跳转、回放与字幕合成路径是否扰动节奏 |
| `audio-switch` | 目标音轨和切后推进 | 保留。以新轨首音为边界，记录声道、采样率、引擎延迟和新段偏移 |
| `long-play` | 十分钟连续播放、内存样本和进度回读 | 保留功能和内存预算分开。补分段输出偏移、停顿、末段冻结和内存趋势 |
| `network-recovery` | 本地 Emby 故障与播放恢复 | 保留停供、恢复证据。补恢复后的偏移持续时间和画面前进速度，不能只看请求成功 |
| `remote-base` | 真实固定 SDR 源首播、操作与续播 | 记录实际轨和模式。已有独立服务中断例外只能得本地验证，不能转正 |
| `remote-hdr` | 固定 HDR10 或有 HDR10 基础层的路径 | 核对源、转换、实际输出和分段估计。不能把片名或编码当成 HDR 已开启 |
| `remote-dv5` | 真实纯 DV5 与转换路径 | 保留硬件视频处理器和 RGB 着色器区分。缺扩展单列，不能用 DV8 基础层替代 |
| `codec-matrix` | 三次不同尝试及各自的路径 | 保留严格聚合。同一尝试不得充当多个样本，按实际路径拆分偏移 |
| `native-matrix` | 原生播放、网络、负例及附加场景 | 保留完整回执和负例。离屏运行只验证内核行为，显示证据单独标未验证 |
| `emby-lab` | 本地文件、无故障和受限真实链路 | 保留 Windows 与 FFmpeg 读入分层、事件命中、实际消耗及片尾活性。补按故障重复计算回稳 |
| `fixture-normal` | 受控正常标记片 | 保留独立采样正例。补已知正负偏移、采集时钟偏差和无声区 |
| `fixture-navigation` | 导航故障注入 | 保留检测器自检，不能当作真实页面失败 |
| `fixture-controls` | 菜单、换版本、长按取消、暂停、合并跳转与回执 | 保留。补调整补偿后重进、按片覆盖和清除，观察当前档位 |
| `fixture-freeze` | 静帧反例 | 保留。再测片尾冻结以及没有刷新统计时的未知状态 |
| `fixture-mute` | 静音反例 | 保留。区分有音轨静音、音频缺失与纯视频输入 |
| `fixture-late` | 已知延迟的反例 | 保留原阈值。补反方向、靠近边界、固定偏置与缓慢漂移 |
| `fixture-hdr` | 受控 PQ 标记和 HDR 诊断 | 保留色彩自检。只证明合成器路径，不能宣称面板亮度或口型 |

<!-- /inventory -->

## 原生矩阵外的定向场景

[原生运行器](../../tools/harness/native.mjs)在同一隔离产物目录下执行。离屏设备没有可见屏幕证据。

<!-- inventory extras -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `deep-resume` | 深续播、版本变化、慢读和被拒绝的响应 | 保留读取字节、打开与恢复分解。文件大小和样片专用预算不外推 |
| `cancel-open` | 两种读取器在响应头或正文中取消再打开 | 保留取消耗时、次数、旧请求隔离与新时钟推进 |
| `stalled-playback` | 停供时查询时长、定位和停止等 | 查询小于 250 ms，定位和停止小于 1500 ms。补操作后显示状态和本代首次稳定同步 |
| `retry-hdr` | 同源失败、拒绝、重开后保留 PQ 及切换 | 保留重试状态机。实机另验用户点击、故障页持续 HDR、重试首帧及退出还原 |
| `burst-playback` | 短时停发后恢复和自然结束 | 保留画面和音频数量。最大间隔和丢帧归入性能，停发尾部仍须推进 |
| `slow-playback` | 持续低供给时音视频进展 | 保留低速独立门限，另查视频调度是否被音频补给长期占用 |
| `surround-playback` | 环绕音轨切换、定位、暂停恢复、自然播完 | 保留四种操作。补 PCM 和实际输出路径对照，无法证明外部功放同步 |
| `mkv-recovery` | 同一 MKV 包起点、中部、断点续传、超时 | 保留精确字节、无重复读、片尾正常和超时归因。补恢复后连续性 |
| `av-sync-recovery` | 停供后音频时间戳缺口、两路推进、片尾对齐 | 矩阵保留 1500 ms 缺口和 0、±125 ms 补偿，追加 0、500、10000 ms 缺口。分列早段与尾段，实际显示回稳还需可见窗口 |
| `switch-offset` | 播放中换音轨、暂停连换三次音轨、暂停切内封字幕，分别启用或禁用包缓存 | 0、±250 ms 生效后测试 18 种组合。检查换轨前后音频位置、即时重绘、补偿残差、额外丢帧和恢复 |
| `open-preroll` | 有 B 帧重排的 HEVC，零起点、容差边界、长 GOP 和跨关键帧的七处开播 | 以源文件的 PTS 为准逐个核对首帧和后续采样，检查正常丢帧为零、音频推进与残差。仅软件解码时不证明硬件优化生效 |

<!-- /inventory -->

## 原生清单

对照[生成脚本](../../tools/quality-run/run-native-headless-harness-smoke-test.ps1)。18 项里只有音轨切换显式提供 80 ms 的原提交偏差 P95 上限。七项帧率用例要求匹配刷新率。共同的结构、场景和执行覆盖检查另行保留。

<!-- inventory native -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `local/native-headless-sdr-smoke` | SDR 基本呈现，最少 1 帧 | 保留最小正例，不宣布节奏平稳 |
| `local/native-headless-end-of-stream` | 自然结束和完成事件 | 保留自然结束，补尾段不再更新的反例 |
| `local/native-headless-av-smoke` | 切音轨、最少 40 帧、恢复上限 2000 ms | 保留 80 ms 旧标准，另看切轨后的时钟方向与回稳 |
| `local/native-headless-subtitle-switch` | 切字幕，恢复上限 2000 ms | 保留解码与绘制分离，补首个正确 cue 出现时间 |
| `local/native-headless-sdr-23976` | SDR 23.976 的软件刷新率匹配 | 保留。另跑可见的 59.94 Hz 交替检查和 23.976 Hz 参照 |
| `local/native-headless-sdr-24` | SDR 24 的倍率匹配 | 补 24/60 与 24/59.94，后者存在相位修正，不套用 23.976 的规则 |
| `local/native-headless-sdr-60` | SDR 60 的倍率匹配 | 补一帧一刷与 120 Hz 整数倍刷新，检查漏刷 |
| `local/native-headless-hdr10-23976` | HDR10 23.976 的软件刷新率匹配 | 补真实 PQ 与同流 SDR，检查模式、反馈、节奏和输出偏移 |
| `local/native-headless-hdr10-24` | HDR10 24 的倍率匹配 | 补 24/60 的独立适用判定，不能混入 23.976 |
| `local/native-headless-hdr10-30` | HDR10 30 的倍率匹配 | 补整数倍与 29.97/59.94 的对照 |
| `local/native-headless-hdr10-60` | HDR10 60 的倍率匹配 | 补 4K 持续高负载下的实际路径、解码、帧间隔与显示漏刷 |
| `local/network-reconnect-pause-resume` | 暂停、重连、恢复，至少 10 帧 | 核对恢复后时钟与呈现推进，另测稳定偏移 |
| `local/long-pause-network-recovery` | 长暂停后恢复 | 保留实际暂停时长。恢复重新建段，防止旧队列借帧 |
| `local/demux-read-error-recovery-after-pause` | 暂停后解复用遇错恢复 | 保留触发位置与恢复计数。补尾段复发或假 EOF |
| `local/windows-demux-read-error-recovery-after-pause` | Windows 读入的错误、重试、恢复与无终止码 | 保留真实提供方及重试上限 10，不用其他后端代跑 |
| `local/backward-seek` | 在本地短片后跳，核对原生预算、方向、命中和恢复 | 默认及缩小预算时命中，关闭时真实重定位。检查落点与跳转后推进，独立保存三次采集 |
| `local/native-headless-nonzero-start-timeline` | 非零起点定位，误差和首帧上限 100 与 2000 ms | 保留时间原点。补新一代首个音视频时间和前半秒 |
| `local/native-headless-resume-seek-timeline` | 续播再定位，误差和首帧上限 100 与 2000 ms | 分开首次续播、发起定位与定位后推进，防止沿用前一段 |
| `local/native-headless-missing-file-error` | 打开媒体源前的结构化缺文件错误 | 只有预期阶段、代码和真实尝试同时成立才算负例成功。无显示期望 |

<!-- /inventory -->

## 公开参考清单

按[公开示例](playback-quality-reference-manifest.example.json)逐条复核显式期望。清单示例不保证素材今天可访问。可用性、源特征和实际结果独立报告。

<!-- inventory public -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `w3c/ui-freeze-regression-sintel` | 自然结束，检查 UI 冻结回归 | 保留完成证据，补真实 UI 在片尾可操作 |
| `jellyfin/sdr-hevc-main10-1080p60-3m` | SDR 60 fps，启动上限 5 秒 | 与下一条一起验证格式路径。片源不同，不能从两者推导 HDR 的净开销 |
| `jellyfin/hdr10-hevc-main10-1080p60-10m` | HDR10 60 fps，启动 5 秒 | 保留 HDR 颜色和饥饿。补显示统计缺失时的未知状态 |
| `jellyfin/hdr10-http-timeline-10s` | 网络定位，误差 500 ms、恢复 5 秒 | 保留 HTTP 与重定位分解。补动作后半秒与稳定段 |
| `jellyfin/hdr10-hevc-main10-1080p60-10m-force-sdr` | 强制 SDR，启动 5 秒 | 按实际回退输出分类。对比同流原生 PQ，不单看源的 HDR 标志 |
| `jellyfin/hdr10-hevc-main10-4k60-50m` | 4K60 HDR10，启动 7 秒 | 保留高吞吐与饥饿。补音视频双路饱和与显存路径 |
| `jellyfin/dv-profile5-hevc-4k60` | 纯 DV5，启动 7 秒 | 保留能力边界和转换，补实际路径、切换和饥饿。不能用可播替代同步 |
| `jellyfin/dv-profile8-1-hevc-4k60-hdr10-fallback` | DV8.1 基础层回退，启动 7 秒 | 保留基础层与实际 HDR10，补与匹配输出模式的对照 |
| `local/chimera-23976-hdr10-cadence` | 最大间隔 104.3，P95 52.1，P99 83.4，旧偏差 P95 80 ms | 保留刷新率匹配和旧上限。补实际 2、3 刷交替及缺测上下界 |
| `local/sdr-resume-seek-timeline` | 续播定位，误差 500 ms、恢复 2 秒 | 保留验收。补连续回退、预卷排除、重新锁定和首半秒非预卷丢帧 |
| `local/missing-file-error-handling` | 缺文件错误场景 | 保留打开媒体源的实际失败，明确负例的期望与普通正例失败的区别 |

<!-- /inventory -->

## 私有清单的公开模板

只检查仓库内的[模板](private/reference-manifest.template.json)，不枚举本机账号或媒体。新生成的私有清单必须另查实际生效的期望。

<!-- inventory template -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `private-emby/example-sdr/smoke` | 自然结束，启动 5 秒，旧偏差 P95 80 ms | 保留回归，补帧尾活性、转场与分段偏移 |
| `private-emby/example-sdr/timeline` | 定位，启动 5 秒，误差 500 ms | 未显式配置恢复上限，先采样恢复耗时和首半秒 |
| `private-emby/example-hdr10/output` | HDR10 输出，启动 7 秒 | 补真实模式与可见输出 |
| `private-emby/example-hdr10/force-sdr` | 强制 SDR，启动 7 秒 | 对照实际 SDR 回退，检查应用了正确补偿 |
| `private-emby/example-hdr10/cadence-23976` | 与公开电影帧率例相同的间隔和旧偏差标准 | 补实际 59.94 刷新序列及其他模式不适用的判定 |
| `private-emby/example-hdr10/buffering` | 网络缓冲和饥饿，启动 7 秒 | 补读等待、缓存、恢复后偏移和故障复发 |
| `private-emby/example-dv/dv5` | 纯 DV5 的支持路径，启动 7 秒 | 按扩展能力与转换路径分开，保留不支持证据 |
| `private-emby/example-dv/profile8-hdr10-fallback` | DV8 基础层回退，启动 7 秒 | 按真实 HDR10 输出分层，同标题不同版本先核对输入 |
| `private-emby/example-error/missing-file` | 打开媒体源失败 | 保留结构化错误，不伪造媒体或显示参数 |

<!-- /inventory -->

## C++ 测试源

[原生测试目录](../../tests/NoiraPlayer.Native.Tests)。AudioOutput、HttpMediaInput 和 NativePlaybackGraphHeadlessSmoke 由矩阵覆盖，其余由 core-units 执行。

<!-- inventory nativeTests -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `AudioBufferAccumulatorTests` | 音频缓冲累积 | 保留部分包、清空与提交边界，不用缓冲量替代时钟 |
| `AudioFramePrerollTests` | 音频预卷 | 保留截断与首个可听样本，定位前后独立计数 |
| `AudioFrameTimelineTests` | 样本数和媒体时间戳 | 保留缺口与连续性，补非零起点与长缺口后残差 |
| `AudioOutputTests` | 音频输出和设备行为 | 保留引擎时钟与队列，缺设备单列，不能声明回传延迟 |
| `D3D11SharedDecodeBridgeTests` | 共享解码桥 | 保留资源与同步路径，单列拷贝回退 |
| `DecoderEagainRecoveryTests` | 解码器重试和恢复 | 保留耗尽反例，核对报告计数关系 |
| `DisplayRefreshRatePolicyTests` | 显示倍率策略 | 保留 2.5 倍兼容，补 60.000 与 59.940 的区别 |
| `DolbyVisionConfigurationTests` | 杜比视界配置 | 保留映射与不支持路径，配合实机色彩 |
| `DxDeviceResourcesOffscreenTests` | 离屏图形资源 | 保留离屏能力边界，缺实际显示时输出未知 |
| `FfmpegReadRecoveryTests` | FFmpeg 读错恢复 | 保留连续失败和终止预算，补每次恢复后的真实推进 |
| `FfmpegSeekReplayCacheTests` | 定位回放缓存 | 保留命中、失效和资源上限，配合深续播性能 |
| `FramePacingTests` | 时钟调度、等待和丢帧判断 | 保留决策级断言。用实际显示回放验证结果 |
| `FilmRefreshPacingTests` | 实测刷新相位与电影帧等待 | 检查反馈滞后一帧、首次保护、多次唤醒、时钟边界、错误输入回退和长时间交替 |
| `HdrDisplayRefreshRateSnapshotTests` | HDR 模式与刷新率快照 | 保留前后模式，确认跨模式不合并 |
| `HttpMediaInputTests` | 媒体请求、分段与错误路径 | 保留 Range、版本、超时和取消。传输通过不等于画面连续 |
| `MediaTimelineTests` | 媒体原点及归一化 | 保留跨起点检查，防止把负起点当用户补偿 |
| `NativePlaybackGraphHeadlessSmokeTests` | 原生图与采样帮助程序 | 保留离屏和桌面合成两种来源，逐条区分可见性 |
| `PlaybackGraphHdrOutputDecisionTests` | HDR 输出决策 | 保留实际能力和回退，配合实机验证重试期间的模式 |
| `PlaybackQualityMetricsTests` | 直方图、计数和快照 | 保留原分位统计。连续跳转时丢弃总数和预滚数同步清零 |
| `PresentationTimingTests` | 提交编号、显示时刻和引擎时间 | 补真实逐帧节奏、冲突、迟到反馈、丢样及代际重置 |
| `RenderLoopWaiterTests` | 渲染循环等待 | 保留唤醒和解除等待。另测实机 CPU 与长尾 |
| `SeekPresentationTrackerTests` | 定位后的首次呈现 | 保留目标与世代。补首半秒丢帧和回稳 |
| `SubtitleBitmapTests` | 位图字幕 | 保留像素与合成路径，检查开启字幕后的节奏 |
| `SubtitleSwitchTransactionTests` | 字幕切换事务 | 保留提交和回滚，确认旧字幕不会混入新段 |
| `SubtitleTimelineTests` | 字幕时间轴 | 保留 cue 边界，补定位与变更补偿后的相对显示 |
| `VideoDecodeWorkerTests` | 异步解码工作线程 | 保留取消、排空与终止，检查停止重试后无残留 |
| `VideoFrameQueueTests` | 视频帧队列 | 保留容量和出入队顺序，不等同交换链排队上限 |
| `VideoPrerollTests` | 非零开播和定位预卷 | 保护首帧容差、硬解协商、杜比视界、包缓存回放、正常播放和原定位语义 |
| `VideoRendererDecisionTests` | 渲染路径决策 | 保留适用路径。实际耗时需相同路径实测 |

<!-- /inventory -->

## 播放质量脚本

[质量工具](../../tools/quality-run)。覆盖工具自测和 CLI 冒烟。

<!-- inventory qualityTools -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `Compare-PlaybackCoreTuningCandidate` | 候选比较与保留决定 | 保留证据不足、拒绝和混合结果。新增显示指标独立版本化 |
| `Export-AppQualityRunReports` | 应用报告导出 | 保留冻结与归属，导出新增字段时明确缺失 |
| `Invoke-PlaybackQualityManifest` | 按清单执行 | 保留每次尝试与结果，失败不能通过重跑消失 |
| `Measure-PlaybackCadenceStability` | 历史间隔和稳定性诊断 | 保留间隔统计。实际 3 比 2 节奏需要顺序证据 |
| `Merge-ReferenceManifests` | 清单合并 | 保留冲突检测。不能把同源尝试重复计作独立重复 |
| `New-PlaybackCoreTuningBaseline` | 构建调优基线 | 保留执行参数与来源。新观测建立独立对照，不覆盖旧基线 |
| `New-PrivateEmbyReferenceManifest` | 私有片源生成 | 保留账号和源脱敏，区分设计预期与实际打开输入 |
| `run-playback-core-checks` | 调度回执 | 保留覆盖与退出码，避免把离屏测试归类为可见 |
| `Test-PublicReferenceMedia` | 公共样片检查 | 保留探测与可访问性，禁止替代真实播放 |
| `Write-AppQualityRunCommand` | 应用命令生成 | 保留动作与输入校验，禁止将期望值注入播放器 |
| `run-playback-quality-cli-smoke-test` | CLI 冒烟 | 保留端到端格式与错误语义，补新增字段兼容例 |

<!-- /inventory -->

## Core 播放质量测试源

[Core 播放质量测试](../../tests/NoiraPlayer.Core.Tests/PlaybackQuality)。下表仅统计该目录内测试类，另有应用诊断、补偿存储和设计约束检查。

<!-- inventory coreQuality -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `AppHostedQualityCaptureContractTests` | 应用宿主抓取边界 | 保留正式应用路径，校验采集代次与退出 |
| `NativePlaybackGraphDecouplingContractTests` | 原生图解耦 | 保留依赖边界。观测不回写播放策略 |
| `NativeQualityMetricsBridgeContractTests` | 跨层字段传递 | 保留桥接完整性，补新增计数的非零样本 |
| `PlaybackQualityCandidateEvidenceGatePolicyTests` | 候选证据门槛 | 保留拒绝证据不足，补分项可比性 |
| `PlaybackQualityCaptureContractTests` | 采集约定 | 保留真实采集与冻结，显式区分零与缺失 |
| `PlaybackQualityCodeTargetCatalogTests` | 诊断代码定位 | 保留映射，区分时钟、调度、显示与外部链路 |
| `PlaybackQualityComparisonSuiteTests` | 多场景比较 | 保留混合判定，严禁用汇总平均掩盖单一路径劣化 |
| `PlaybackQualityDecoderEagainEvidenceContractTests` | 解码重试证据 | 保留缺项、计数矛盾与耗尽的区别 |
| `PlaybackQualityEvaluatorTests` | 质量判定 | 保留旧阈值。新增证据先独立报告，避免调整历史用例来凑通过 |
| `PlaybackQualityExpectedFactoryTests` | 默认期望 | 保留工厂默认与清单显式值的区别 |
| `PlaybackQualityInteractionCaptureTests` | 交互采集 | 保留目标与回执，补第一秒的瞬态 |
| `PlaybackQualityInteractionEvidencePolicyTests` | 交互证据条件 | 保留真实动作、后续推进与缺失 |
| `PlaybackQualityOrchestratorProbeTests` | 编排探针 | 保留打开媒体源前的错误分类，不算实播 |
| `PlaybackQualityReadRecoveryTests` | 读恢复判定 | 保留次数限制，补恢复后持续声画 |
| `PlaybackQualityReferenceCorpusContractTests` | 样本目录约定 | 保留来源、层级和期望，补同流配对验证 |
| `PlaybackQualityReferenceManifestTests` | 清单及报告集 | 保留唯一性、匹配数和严校验阴性例 |
| `PlaybackQualityRenderPhaseComparatorTests` | 渲染阶段差异 | 保留阶段诊断，不能用来证明 GPU 时间 |
| `PlaybackQualityRenderPhaseSummaryTests` | 渲染阶段汇总 | 保留样本量，补路径分组 |
| `PlaybackQualityReportAnalyzerTests` | 模型与符号 | 保留视频减音频方向，显示看板按声音领先为正 |
| `PlaybackQualityReportComposerTests` | 报告组合 | 保留场景与快照绑定 |
| `PlaybackQualityReportMapperTests` | 映射输出 | 保留新旧字段兼容和未提供状态 |
| `PlaybackQualityRunComparatorTests` | 运行比较 | 保留版本与源可比性，新值不能从旧数据推算 |
| `PlaybackQualityRuntimeEvidenceCollectorTests` | 运行时采集 | 保留进程时间范围，分开开流、播放、退出 |
| `PlaybackQualitySeekLatencyContractTests` | 定位延迟 | 保留调用和恢复，补首帧后丢帧与回稳 |
| `PlaybackQualitySourceFingerprintTests` | 来源指纹 | 保留意图与实际打开输入分离 |
| `PlaybackQualityStartupEvidenceTests` | 首帧启动 | 保留开流瓶颈归因，不把刷新切换算成网络 |
| `PlaybackQualityThroughputAttributionPolicyTests` | 吞吐归因 | 保留传输证据与 CPU 读包区别 |
| `PlaybackRefreshRatePolicyTests` | 刷新匹配 | 保留倍率与容差，补实测序列及不适用 |
| `PlaybackTimelineDurationBridgeContractTests` | 片长跨层读取 | 保留可取消与及时响应，另测停供时位置 |

<!-- /inventory -->

## 已有性能预算

按[性能配置](../../tools/harness/performance.mjs)和[基线比较器](../../tools/harness/baseline.mjs)核对。每组数依次是绝对上限、噪声、重大退化幅度。时间为毫秒。每个工作负载 3 次独立尝试，功能失败的尝试不能补成性能胜利。

<!-- inventory perf -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `remote-base` `remote-hdr` `remote-dv5` | 全阶段最大帧间隔 160/10/40，最大丢帧数 2/0/1，续播到样本 8000/500/1500，跳转命令及恢复各 2000/200/500 | 保留旧最差段值。新增显示结果按播放、恢复、定位拆开，同一输出、补偿和版本才汇总 |
| `native-matrix` | 正常打开 2499/250/700，正常总时长 5499/300/1000，重试打开及定位恢复 5999/500/1500，重试总时长 8999/500/1500 | 突发、抖动和 MKV 沿用 160/10/40 与 2/0/1。慢流间隔 500/50/150，丢帧 30/3/8。保留离屏预算 |
| `long-play` | 十分钟至少 60 个内存样本，预算占用千分比 1000/20/100 | 保留峰值预算。补趋势、长播输出漂移和尾部连续性，按会话归一 |
| `focus-web` | 热切换 P95 50/8/20，就绪 P95 100/12/30，节点增长 100/10/30，堆增长 2/0.5/1 MiB | 仅用于浏览器性能。保留 36 次热切换与额外请求检查 |

<!-- /inventory -->

## 关联的交付检查

[独立交付计划](../../tools/harness/run.mjs)。这些检查影响交付可信度，不能替代播放证据。

<!-- inventory store -->

| 用例或测试源 | 现有检查 | 处置与缺口 |
| --- | --- | --- |
| `session-isolation` | 发布构建下的隔离会话 | 保留，不以用户会话替代模拟凭据 |
| `media-transport` | Range、中断、版本变化和证书拒绝 | 保留传输边界，额外需要真实播放验证 |
| `store-package` | 本机包、依赖和内容身份 | 保留匹配被测版本，不代表商店接受 |
| `store-listing` | 商品信息、资源与版本关系 | 保留，与播放比较分开 |
| `store-engine` | 引擎交付证据 | 保留实际构建匹配 |
| `store-upstream-inputs` | 上游输入与许可清单 | 保留。实验移植不自动成为下游交付依赖 |
| `store-pages` | 可选匿名访问 | 保留独立网络要求 |
| `store-submission` | 外部提交结果 | 本地不可验证，不能借其他通过项补齐 |

<!-- /inventory -->


## 专项工具和现场边界

| 工具或入口 | 现在的作用 | 复核结论 |
| --- | --- | --- |
| [桌面探针](../../tools/harness/measure-presentation.mjs) | 对比同编码 SDR 与 PQ，独立读取合成链反馈并可切换排队上限 | 保留真实桌面、反馈覆盖、硬解和转换。只从实际模式回读启动节奏判定，离屏候选值不得代替 |
| [Xbox 日志](../../tools/harness/integration/Get-XboxEvidence.ps1) | 按进程、启动和本次打开采集 | 用户辅助日志只有可观察数据。没有独立动作和进程绑定时不给回归通过 |
| [刷新序列](../../tools/harness/refresh-cadence.mjs) | 单次逐帧重放 | 只认相邻三帧的直接反馈，计数与时间冲突归为缺测 |
| [多策略对照](../../tools/harness/cadence/xbox-selection.mjs) | 分块轮换、配对比较和缺测上下界 | 保留所有轮次。长播与短播单列，手动补偿和时钟适配分开 |
| [定位对照](../../tools/harness/seek/compare-seeks.mjs)与[读取对照](../../tools/harness/seek/xbox-read/summarize.mjs) | 同一跳转操作的读放大、缓存与恢复 | 保留相同目标、命中情况与服务端读入。补新代首帧和其后 1 秒，禁止跨操作拼接 |
| [受控故障](local-emby-lab.md) | 同源文件、干净连接、按时间或字节切断、限速、连续故障、长播 | 核对真正命中和恢复而非代理曾发包。对单次、大流量、复合和长播分别看恢复及性能 |
| [HDR 重试](hdr-retry.md) | 故障页、手动重试、换源、退出 | 保留首次失败。UI 点击和后台重连区分。无模式变化需连续回读，不能只看两端相同 |
| [启动](xbox-hdr-startup.md)与[预读](xbox-read-ahead.md) | 资源代价、启动与缓冲 | 记录故障同时的读等待、库存和首帧。启动提速不能抵消长播回退 |
| [队列对照](xbox-av-queue-study.md)与[历史快照](xbox-av-timing-study.md) | 队列深度、刷新和音频估计的因果拆分 | 保留原设备与方法版本，复算方向和量级，不把观影体感用作标定数值 |
| [节奏投影](cadence-projection.md) | 理想时刻和规则推演 | 可用于验证数学和异常检测，不能代替实际扫描刷新反馈 |

原生 smoke 脚本中的解析夹具仍独立检查字幕最终选择、自然完成、长暂停正常及网络失败、缺字段和矛盾字段、帮助进程迟发错误、HTTP 定位失败、打开 I/O 错误、DV5 的观察与拒绝路径、切音轨、定位耗时及暂停切字幕。这些是报告格式和归因反例，不增加 18 个实播尝试的样本量。
