# 跳转缓存的对照实验

## 选择和范围

先用分组随机交错的对照实验，完整覆盖两个因素各两个取值的组合。固定片源与设备后，五个配置就能回答两个问题。开缓存是否值得？字节上限和时长上限哪个先起作用，两者如何相互影响？

本轮已经实现参数传递、原生回读、报告比较和可重复的合成包测试。Windows 的后跳检查已加入脚本，须在本机跑。下文的随机排程、跨轮统计和留出集确认是执行方案，目前由实验人员安排。未引入搜索依赖、在线自适应或自动放行。

## 一条评测链

| 环节 | 只负责什么 | 防止哪种重复或冲突 |
| --- | --- | --- |
| 原生与 Headless | 在同一次跳转记录实际位置、缓存上限、命中、回退和耗时，核对显式请求 | 不从命中反推参数，不用清单起点推断方向 |
| Evaluator | 根据固定期望做单次检查，记录失败 | 优化过程不能重定阈值或把失败样本删掉 |
| Analyzer | 解释主因和阶段开销 | 解复用、预滚和首帧等待可互相包含，不与总恢复时间相加计分 |
| Comparator | 判断两次运行能否比较，保留差值并标明实验 | 同一构建换参数不能冒充版本升级，同一配置偶尔命中也不产生新配置 |
| 套件与现有性能流程 | 套件检查覆盖、回归和证据，独立的 `--perf` 按设备及工作负载复核性能 | 搜索结果不能覆盖验收决定或写入基线 |
| 将来的实验调度 | 从已允许的取值中提议下一组参数、安排复测并记录顺序 | 不复制上述判定代码，不修改播放器的运行时策略 |

沿用[评测契约](software-playback-quality-metric-contract.md)和[信号定义](playback-test-signals.md)。`native-manifest-runner-v0.6` 的运行摘要保存请求值，未指定的预算留空。`playback-quality-v0.24` 的时间线报告以原生回读为准。清单只表明意图。未执行跳转的场景不能用来证明缓存配置已生效。

## 如何配对

- 同一次构建使用同一个 helper 文件，记录其校验值、设备和驱动。比较器核对报告的修订、构建配置、核心与采集器版本。报告中的构建标签不能证明本机二进制相同，实验者还要固定文件和设备。
- 固定打开的媒体、轨道、起点、目标、时长、运行器、评测版本及期望。每次使用新的 `attemptId` 和独立报告目录。记录冷热状态和调度顺序。在一个组内使用同一预热策略，网络与本地、前跳与后跳分组。
- 用 `position.preSeekPositionTicks - position.seekTargetPositionTicks` 计算实际回跳距离。正值为后跳，负值为前跳。比较器核对方向，实验者还应核对实际距离是否落在预先指定的范围内。边界样本保留并单独分析。
- `environment.baselineSeekCacheConfiguration` 与 `candidateSeekCacheConfiguration` 分别取 `off` 或实际字节、包数和时长组成的键。只有同构建、不同配置且证据完整的时间线配对才会设置 `isSeekCacheExperiment=true`。改变构建又同时改变缓存参数时，无法分离两个效果，返回 `insufficient-evidence`。
- `isSeekCacheExperiment` 仅说明可以做参数对照。即使单次结果改善，正式验收仍保留 `same-build` 的弱证据限制。相同构建相同配置的 A/A 重复用于观察噪声。缺字段的旧报告可查阅，需要配置归因时重新采集。

## 五种配置

原生和 Headless 默认都开启跳转缓存。默认上限为 48 MiB、32,768 个包、12 秒。三个上限同时生效。为控制资源使用，实验入口只允许向下调整字节与时长预算，包数固定。禁用时不能再指定预算。

| 配置 | PowerShell 附加参数 | 回跳 3 秒 | 5 秒 | 7 秒 | 9 秒 |
| --- | --- | --- | --- | --- | --- |
| 关闭对照 | `-DisableSeekPacketCache` | 禁用 | 禁用 | 禁用 | 禁用 |
| 24 MiB、6 秒 | `-SeekCacheMiB 24 -SeekCacheSeconds 6` | 命中 | 未命中 | 未命中 | 未命中 |
| 24 MiB、12 秒 | `-SeekCacheMiB 24` | 命中 | 未命中 | 未命中 | 未命中 |
| 48 MiB、6 秒 | `-SeekCacheSeconds 6` | 命中 | 命中 | 未命中 | 未命中 |
| 48 MiB、12 秒 | 无 | 命中 | 命中 | 命中 | 未命中 |

四个开启组合来自 [C++ 缓存测试](../../tests/NoiraPlayer.Native.Tests/FfmpegSeekReplayCacheTests.cpp)，使用总有效载荷 50 Mbps、每秒一个视频关键帧的合成音视频包。关闭是额外的功能对照。默认值已经在四个组合内，无需再跑一个同名配置。

48 MiB 在这里约等于 `48 × 1024² × 8 / 50,000,000 ≈ 8.05` 秒有效载荷，24 MiB 约为 4.03 秒。真实可用距离还取决于关键帧、变码率、音轨、包数和预读。即使预读已越过目标，真正前跳仍应走解复用重定位。保留 [网络前跳检查](../../tools/harness/seek/seek-network.mjs) 的未命中断言。表中结果只验证缓存算法，不能推出设备恢复耗时或进程内存。

## Windows 执行顺序

1. 依照[本地验证流程](playback-core-quality-validation.md)重新构建匹配的原生 helper 与 Headless。运行 `tools/quality-run/run-native-headless-harness-smoke-test.ps1 -IsolatedOutput`。确认默认和缩小预算的短距离后跳命中，关闭时走重定位，前跳未命中。三种后跳探针使用独立目录，不进入正式样本库。
2. 使用固定本地时间线清单和足够长的媒体测试较远回跳。比如从 0 开始采样 24 秒，目标为 50,000,000 ticks，即第 5 秒。helper 约在半程跳转，预计回跳约 7 秒，最终以原生位置为准。不要把短探针的结果当作长距离成功。
3. 先做默认值的 A/A 重复。每轮在每个组里各跑五种配置一次，打乱顺序并保留随机种子。先做三轮探索以估计波动。波动接近差值时增加完整轮次，不能用三次样本宣称尾延迟改善。
4. 对每个组和每轮计算候选减默认值的 `position.seekRecoveryDurationMs`，汇报配对差的中位数、四分位距、有效对数、缺测与失败数。负值表示更快。缓存命中、未命中都纳入对应配置，不按命中筛选。命中率、回退原因、阶段耗时用于解释变化。
5. 落点、连续性、非预滚丢帧和音画同步按既有检查约束。质量失败的候选不能靠更快的均值胜出。缺首帧、超时、传输干扰、不可比或未执行分别记录原因，不填零，不悄悄丢弃。性能在噪声内相近时优先考虑较低预算，并核对实测内存。
6. 在未用于选择的码率、关键帧间距和设备上复跑候选。选定参数后固定配置再比较构建。生产默认值如需变更，单独评审并用固定构建的配置对照证明效果。原生性能矩阵从 `matrix-v3` 开始使用新默认值，保留 v2。单独运行 `node tools/harness/run.mjs --perf --case native-matrix`，没有同条件基线就标为待测，禁止实验自动更新基线。

以下命令示意单次采集。在仓库根目录将 `$manifest` 与 `$helper` 指向已核对的本地清单和程序。每次更换输出目录，按上表选择一组参数。

```powershell
$run = @{
    ManifestPath = $manifest
    NativeHelperExe = $helper
    DurationSeconds = 24
    ReportsDir = "artifacts/quality-run/seek-exp/$([guid]::NewGuid().ToString('N'))"
}
.\tools\quality-run\Invoke-PlaybackQualityManifest.ps1 @run -SeekCacheMiB 24 -SeekCacheSeconds 6
```

## 何时值得加入搜索器

实验设计参考 [NIST 随机区组](https://www.itl.nist.gov/div898/handbook/pri/section3/pri332.htm) 和 [Google Benchmark 随机交错](https://google.github.io/benchmark/random_interleaving.html)。前者控制材料和设备差异，后者减轻顺序、温度和后台负载的影响。两者共同决定一份执行计划。

如果待测组合增长到无法穷举，先按 [irace](https://mlopez-ibanez.github.io/irace/) 的思路在相同的完整样本轮次后淘汰明显落后的组合。避免同时使用 [ASHA](https://docs.ray.io/en/latest/tune/api/schedulers.html) 做第二轮早停。缩短单次播放会改变缓存填充和跳转距离，不能直接充当低成本的等价测量。

只有单次测量昂贵且有足够稳定的历史数据时，再比较随机搜索、局部搜索与受约束的贝叶斯优化。参考 [Nevergrad 的 ask/tell](https://facebookresearch.github.io/nevergrad/optimization.html) 将候选生成和测量分开。在相同预算、样本与留出集下选择一种生成策略，沿用现有判定链。多个资源目标存在真实取舍时再展示 [Pareto 前沿](https://optuna.readthedocs.io/en/stable/tutorial/20_recipes/002_multi_objective.html)。实时自适应会在一次测量中改变参数，应作为独立策略另行验证。
