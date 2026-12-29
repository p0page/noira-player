# Xbox 候选包只读取证

在 Windows 上用 PowerShell 7 读取已装候选包的 Xbox 开发主机。使用专用局域网，确保主机与 PC 时钟同步。`$layout` 指向该候选的解包目录，内有 `AppxManifest.xml`。脚本不会安装、启动或关闭应用，也不会发送登录文件。

按 [Xbox 调试连接](../../../docs/qa/private/README.md#xbox-调试连接) 首次配对。`$env:NOIRA_XBOX` 仅在配对时提供已核实的主机私有 IPv4。首次连接先读取证书，确认地址和 SHA-256 指纹后再输入凭据。只有成功读取包清单才会写入主检出下由 Windows 保护的 `.private/xbox-qa.json`。后续连接始终核对证书，失败时不会改用其他主机。

```powershell
./tools/harness/integration/Set-XboxPortal.ps1 -Console $env:NOIRA_XBOX -Port 11443
```

在任一关联 worktree 采集一次新启动的证据。

```powershell
$since = [DateTimeOffset]::UtcNow
# 在 Xbox 冷启动一次，使用手柄登录、播放、定位并返回详情，保持应用前台。
& ./tools/harness/integration/Get-XboxEvidence.ps1 -LayoutDirectory $layout -Since $since
```

临时连接仍可同时指定 `-Console`、`-Credential (Get-Credential)` 和可选的 `-Port`，不会读取或覆盖配对信息。只有临时连接到使用自签证书且已独立核实的开发机时，才加 `-TrustDevelopmentConsole` 跳过本次证书校验。

脚本通过 HTTPS 读取 Device Portal 包清单。包名、版本、架构、发布者标识必须与候选匹配。匹配后只读该包 LocalState 中的进程诊断，要求唯一一次新启动，核对 PID、版本、启动标识和连续序号。原始事件仅在内存中处理，默认报告只含核对结果、候选清单摘要和事件计数。

采集的 `-Since` 应对应要观察的这次启动。安装过程中，系统或用户可能短暂启动旧版、挂起，然后才启动新版。混用安装开始时间和本次启动时间会让旧进程混入有效范围。发生这种情况时先核实进程、版本和启动时刻，再只读收集当前启动。保留挂起、缺行、多次启动的拒绝规则，不要剪接日志。

排查音画同步时可加 `-IncludeSync`，不需要从 PC 登录 Emby。对同一播放、同一时刻相邻的 `metrics` 和 `quality`，脚本只统计正在播放且音视频已启动的样本。开播、跳转、恢复播放、切音轨和切线路分别统计。每段输出样本数、采样跨度、最小值、中位数和最大值。毫秒差按音频时钟减最近提交的视频时间戳计算，正数表示音频领先。这与渲染决策前的漂移采样时点不同，无法反映电视和音响的最终输出延迟。

手动补偿生效时，同组的 `av-offset` 给出最近成功呈现时实际施加的补偿。正值表示让声音延后。窗口中的 `appliedDelayMs` 为这项补偿的中位数，`residualMs` 为逐样本计算「原始时钟差 + 已生效补偿」后的中位数。不能直接把两个中位数相加。整段为零或旧包没有该事件时不生成补偿窗口。进行基准回归前，请确认两项默认值为零且测试片源跟随默认值。

`clock` 直接使用原始时钟，`adjustedClock` 使用逐样本补偿后的时钟。原始的 `sustained` 标记仍会保留。需先看 `coverage`、`coherent` 和 `level`，不能从缺少告警推断同步正常。帧率已知、至少 8 个样本、跨度至少 4 秒、采样空洞不超过 1 秒且时钟连续，才有资格判为 `clear`。同向偏差持续超过 50 ms 和一帧加 10 ms 两者中的较大值，记为 `warning`。将 50 ms 换成 100 ms 仍超标时为 `severe`。每段偏差也必须满足上述样本数、跨度与间隔要求。其余证据不足的情况为 `unknown`。局部已证实的异常不因其他地方缺测而消失。

暂停、重试、回退线路和切换版本会截断窗口。线路候选即使未打开也有独立编号，回退后的原线路保留原编号，另起一段。仅凭 `stop-continued` 或旧会话停止上报成功无法判断离开页面。请对照后续 `open`、`route-commit`、`route-rollback` 与 `returned`。逐帧节奏需要另外的[实机采样](../../../docs/qa/xbox-refresh-alignment.md)，这些半秒快照不含每帧停留的刷新次数。

新包可另附 `modeRefreshHz` 和 `presentation`。前者是 HDMI 模式回读。后者按同一帧的选帧、提交和驱动显示反馈配对，提供排队上限、实际刷新率、覆盖量、`returnToDisplayMs` 和 `outputLeadMs`。其中 `presentation.residualMs` 对比输出领先估计和当前补偿，与外层旧字段的取样时点不同。缺失和过期反馈不能按零处理。详见[显示测量的定义和对照](../../../docs/qa/presentation-timing.md#怎样读报告)。

如有 `sustained`，它描述这段里符合[持续偏移条件](../README.md#入口与证据)的最长连续区间，包含样本数、跨度和带方向的中位数。暂停、跳转或采样中断前后的数据不拼接。没有帧率或足够样本时不推断是否同步。

同一次 `-IncludeSync` 还给出每段的 `displayEvidence`，详见[测试体系](../../../docs/qa/playback-test-system.md)。先看 `sync.state` 和 `cadence.state` 各自的状态。前者按同帧显示估计给出声画差、已生效补偿、残差、波动与首尾差。这里的 `sync.sustained` 以至少 4 秒的连续观测分别记录领先和落后最少持续了多少毫秒的偏差，不套用原始时钟阈值。后者只对确认的 23.976 fps 与 59.94 Hz 组合统计 2、3 刷交替。另看 `cadence.holds.overThree` 是否出现至少四刷的长停留。没有显示序列的旧包只保留原有可证实部分。

普通事件仍按每个进程 2 MiB 轮转，额外的节奏记录最多占用 1 MiB，单文件最多 3 MiB，最多保留三个进程的记录。轮转后缺启动标记的日志继续拒绝判定。采集器只导出数字统计，不能用读到新字段证明用户实际看到了画面。

`-IncludeSync` 同时返回最近 32 个 `transitions`，保留相对启动时间、播放编号、事件名及允许的错误类别、停止上报结果或 HRESULT。先看 `playback-failed`、`retry-begin`、`retry-open` 和下一次 `open`，再与页面卸载和引擎停止对照。手动重试也会上报旧播放停止。`stop-report accepted` 不能单独证明用户按了返回，缺少 `returned` 也无法确证进程崩溃。旧包缺少阶段事件时不要补推。详见[失败与重试判读](../../../docs/qa/hdr-retry.md#如何判断重试到哪一步)。

门户清单不能证明机上文件逐字节一致，日志也不能证明手柄输入和最终画面。即使读到完整事件，结果仍为 `input=assisted`、`status=unverified`，退出码 2。缺包、权限不足、日志轮转或多次启动时查看 `reason`。完整 Windows 回归和 Xbox 辅助验证分别报告。

[本地定位实验](../seek/SeekComparison.md)保留独立临时 Emby 及 PC Debug 专项能力。历史 Xbox 定位记录仅用于离线对照。
