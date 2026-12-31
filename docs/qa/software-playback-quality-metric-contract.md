# 播放评测指标契约

[文档首页](../README.md) · [运行验证](playback-core-quality-validation.md) · [样本格式](private/README.md) · [设备验收](xbox-playback.md)

先确认用例实际执行，再判读播放结果，最后比较两个版本。报告通过严格校验，仍可能记录播放失败。

本文保留原生质量报告的历史判定。显示路径、时钟方向、实际刷新节奏和观测覆盖见[播放测试体系](playback-test-system.md)。字段的用途与限制见[逐项复核](playback-test-signals.md)。

## 报告有效性

1. **身份**　`report.runId` 对应 `caseId`。每次原生调用的 `execution.attemptId` 应与本轮运行记录一致。核对实际被测提交、构建配置、runner、场景和证据等级。跨工作树时以被测版本为准。
2. **范围**　按本轮实际执行的 manifest 校验。`expectedCaseCount`、`reportCount`、`matchedCaseCount` 均应等于所选数量。检查重复、额外、缺失和归属不明的报告。
3. **校验**　检查 `structureValid`、`executionValid` 和 `isValid`。正式的 stable 和 challenge 用例要求真实原生或应用播放证据。仅有编排错误、探针、合成数据或未执行的 skip，均不满足要求。
4. **来源**　仅当 `execution.sourceOpened=true` 时比较实际源元数据与期望。打开前的原生错误若有真实尝试、足够证据等级、场景、来源、状态和结构化错误，可以成为有效失败证据。解析失败而未调用播放器的错误不能归给播放器。
5. **缺失值**　显式的零与字段缺失分开处理。禁止从文件名、用例标签、预期或相邻运行补写实测值。缺失信号先核对原生快照、WinRT、Core、App 映射和冻结快照。

| `result` | 如何处理 |
| --- | --- |
| `pass` | 仅说明本次场景满足已定义的检查 |
| `fail` | 查看 `checks`、`failureArea`、`failureClass` 与实际值。环境归因仍保留失败结果 |
| `unsupported` | 保留源分类与能力限制，无需伪造解码或输出数据 |
| `error` | 查看 `error.code`、`error.operation`、失败阶段及本次实际观察到的信号 |
| `skip` | 记录未执行的原因，不能计作已验证 |

`completed` 是执行状态，`observed` 是观测状态。二者都不能替代质量结果。保留脱敏的原始输出、版本及命令参数，禁止为通过检查而降低阈值。

## 场景证据

每个 case 只表达一个主动场景。`executionRequirement.scenario` 从清单到最终报告保持一致。

| 场景 | 必须分辨的事实 |
| --- | --- |
| `playback` | 请求时长、实际观察时间、媒体推进量、缓冲、掉帧和音画同步 |
| `timeline` | 绝对目标、实际落点、调用返回、恢复首帧和后续推进。错误提前终止时只比较实际记录的目标 |
| `pause-resume` | 暂停达到请求时长，恢复后位置、解码帧和呈现帧都推进，`playbackFailed=false`。核对前值、后值与差值 |
| `audio-switch` | 目标轨确实选中，媒体位置和提交的音频帧继续增加，记录切换与恢复耗时 |
| `subtitle-switch` | 核对目标轨、切换事件、`subtitleDecodedCueCount` 和 `subtitleCueRenderCount`。验证显示需至少一个实际渲染的 cue |
| `end-of-stream` | 自然播完并观察到完成事件。手动停止或探针标记不能证明自然结束 |

服务端返回章节时，`source.hasChapterMetadata`、`source.chapterCount` 和 `source.chapters` 分别说明字段存在、数量和明细。缺失、空数组与有章节是三种情况。验证章节跳转仍需实际操作。

### 跳转

`seekTargetPositionTicks` 在清单、调用和报告中一致。`seekPositionErrorMs` 只衡量落点误差。`seekOperationDurationMs` 记录调用返回耗时，`seekRecoveryDurationMs` 从发起跳转计至新一代画面首次成功呈现。尚未观察到首帧时恢复耗时未知。

分别记录锁等待、线程静默、缓存判定、状态重置、媒体定位、解码器清理、预卷和线程重启。缓存命中时 `seekDemuxTargetTicks=-1` 且 `seekFallbackReason=none`。未命中时保留实际目标和回退原因。字幕切换也只有本次目标流实际命中缓存时才能跳过重定位。

### 观察窗口与帧节奏

- 比较 `execution.requestedSampleDurationMs`、单调时钟实测的 `observedSampleWallClockDurationMs` 和 `modelAnalysis.sample.observedSampleDurationMs`。`SampleWallClockCoverage` 不足先查采集，`SampleWindowCoverage` 不足说明媒体推进不够。
- 同一个播放窗口内，`nonPrerollDroppedFrames = droppedVideoFrames - seekPrerollDroppedFrames`。保留两个原始计数。缺项或预滚数超过总数时，派生数和比例不可用。只把已确认呈现的帧计入该窗口推进量。Xbox 已汇总的额外丢帧直接使用，避免再减一次。
- `MaxDroppedFrames` 约束非预滚丢帧。丢帧百分比的分母为呈现帧和非预滚丢帧之和，分母为零时不计算。另查落点、首帧等待、最长呈现间隔和播放推进，避免遗漏无丢帧的停顿。
- 媒体推进秒数按 `(renderedVideoFrames + nonPrerollDroppedFrames) / source.frameRate` 计算。若时间线测试的跳转重置了计数，先用跳转前的 `preSeekDroppedVideoFrames` 和 `preSeekPrerollDroppedFrames` 单独求差，分别计算前后窗口的推进量，再相加。边界容差取一帧与 100ms 的较大值。只有自然结束且已完成 EOF 时才按剩余片长缩短窗口。暂停与恢复轮询时间不抵扣观察窗口。
- 同时检查过快和过慢的呈现。仅在确认视频存在且音轨数为零时排除音频饥饿检查。无音频不能评价音画同步。

## 故障归因

从评测规则 `playback-quality-v0.23` 和分析器版本 9 起，Evaluator 记录每个检查的状态、信号和失败类别。Analyzer 与它按同一优先级选择主因。主因的区域、类别、预期和实测来自同一个失败检查。同一区域同时有环境问题和播放器问题时，优先排查阻断优化的环境问题。其余失败保留在 `failedChecks`。诊断文案和检查排列顺序不参与判定。

| 问题 | 先查什么 |
| --- | --- |
| 启动慢 | 仅统计标记为 `measured` 的启动 read/seek 等待。超过门限且等待足以解释超时量、占启动时间至少 25% 时归为 `transport-wait-dominant`。没有实测证据时保留未知 |
| 播放中卡顿 | 对照首帧后的 `buffers.playbackDemuxReadDurationMs`、`playbackTransport*` 和媒体推进量，区分传输、解复用与下游调度 |
| 解码无进展 | 在 `timing` 下核对 `videoDecoderSendPacketEagainCount`、`videoDecoderDoubleEagainRetryCount`、`videoDecoderDoubleEagainRecoveryCount`、`videoDecoderDoubleEagainExhaustedCount`。完成原生播放时四项均需显式记录 |
| HDR 异常 | 区分实际源、显示能力、交换链和 DXGI 转换结果。软件刷新率与色彩空间无法证明电视实际输入信号 |

双 EAGAIN 的恢复数不能超过重试数，重试数和耗尽数都不能超过 send EAGAIN 数。缺项属于采集不足，计数矛盾属于评测工具错误，实际耗尽属于解码恢复失败。

## 候选比较

- 比较历史报告前，用同一版规则重新评测两侧，保留原始报告。若旧报告缺少必要的原始证据，重新采样。
- Comparator 对一次跳转的 `position.seekPositionErrorMs` 只记录一次变化。若两侧的 `expected.maxSeekPositionErrorMs` 不同，阈值变化进入 `policyChanges`，实测误差仍可显示趋势。此时不把通过状态的变化计为执行改善，需在相同阈值下复核。即使其他用例因传输等待被隔离，也不能据此接受候选。
- 例如落点误差同为 150 ms，把上限从 100 ms 调到 200 ms 只会让该项从失败变成通过。若误差降到 120 ms，可报告减少了 30 ms，但它仍超过原上限。
- 评测规则 `playback-quality-v0.22` 和分析器版本 8 开始使用非预滚口径。重新构建原生采集程序并重建基线。分别核对 `evaluationVersion`、schema、指标及分析器版本。两轮保持相同场景、runner、证据等级、环境、采样时长和超时参数，记录各自构建身份。
- `sourceLocatorHash` 关联测试意图。两侧已打开源时还需核对 `openedSourceHash` 及算法。不可比时返回 `insufficient-evidence`，不从快慢得出改进结论。
- 远端样本交错重复运行。仅普通播放在任一侧传输读取等待达到请求窗口的 25% 时按 `environment.playbackTransportWait` 隔离。保留该用例结果。只有这一项阻断、其余可比用例有改善且没有回归或混合结果时，整体接受的风险仍为 `medium`。
- P95/P99 改善且无丢帧时，只允许忽略不超过候选 `lateFrameDropToleranceMs` 的轻微最大间隔增量。单次离群值和明显并行播放干扰应保留并注明。
- 从 `activeGate` 定位首个阻断项。自动保留只接受 `action=accept-candidate` 且 `risk=low`。阶段耗时、通过数或单个信号都不能替代最终判定。

## 后续实验设计

可先用一个固定跳转场景试验受约束的贝叶斯优化。以下是实验设计，当前工具尚未实现参数搜索。

1. 锁定片源、跳转位置、设备、构建配置、缓存冷热状态、评测版本和验收阈值。只允许搜索明确列出的播放器参数，记录每次尝试的参数、构建和 `attemptId`。
2. 在同一设备上交错重复运行基线和候选。以每对运行的 `position.seekRecoveryDurationMs` 差值为观测，目标是降低中位数，同时保留离散程度。首帧未出现时恢复时间未知，不能填零。
3. 分开记录约束和证据状态。落点超限、非预滚丢帧或音画同步回归属于约束失败。缺失、不可比和未执行的样本先补证据，不作为有效耗时输入。保留实际失败，避免搜索只看成功运行。
4. 优化器只建议下一组参数。用未参与搜索的样本复跑候选，仍通过现有评测、比较和套件验收决定是否保留。搜索期间不修改验收阈值。
