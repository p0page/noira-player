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

排查音画同步时可加 `-IncludeSync`，不需要从 PC 登录 Emby。对同一播放、同一时刻相邻的 `metrics` 和 `quality`，脚本只统计正在播放且音视频已启动的样本。开播、跳转、恢复播放、切音轨和切线路分别统计。每段输出样本数、采样跨度、最小值、中位数和最大值。毫秒差按音频时钟减最近提交的视频时间戳计算，正数表示音频领先。这与渲染决策前的漂移采样时点不同，无法反映电视和音响的最终输出延迟。

手动补偿生效时，同组的 `av-offset` 给出最近成功呈现时实际施加的补偿。正值表示让声音延后。窗口中的 `appliedDelayMs` 为这项补偿的中位数，`residualMs` 为逐样本计算「原始时钟差 + 已生效补偿」后的中位数。不能直接把两个中位数相加。整段为零或旧包没有该事件时维持旧报告格式。原始时钟差和 `sustained` 的判定规则不变。进行基准回归前，请确认两项默认值为零且测试片源跟随默认值。

如有 `sustained`，它描述这段里符合[持续偏移条件](../README.md#入口与证据)的最长连续区间，包含样本数、跨度和带方向的中位数。暂停、跳转或采样中断前后的数据不拼接。没有帧率或足够样本时不推断是否同步。

门户清单不能证明机上文件逐字节一致，日志也不能证明手柄输入和最终画面。即使读到完整事件，结果仍为 `input=assisted`、`status=unverified`，退出码 2。缺包、权限不足、日志轮转或多次启动时查看 `reason`。完整 Windows 回归和 Xbox 辅助验证分别报告。

[本地定位实验](../seek/SeekComparison.md)保留独立临时 Emby 及 PC Debug 专项能力。历史 Xbox 定位记录仅用于离线对照。
