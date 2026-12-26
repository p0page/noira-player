# Xbox 候选包只读取证

在已安装本次候选包的开发主机上执行。使用专用局域网和 PowerShell 7，确保主机与 PC 时钟同步。`$layout` 指向该候选的解包目录，内有 `AppxManifest.xml`。`$env:NOIRA_XBOX` 为已确认的开发主机私有 IPv4。门户凭据通过 `Get-Credential` 提供，脚本不会安装、启动或关闭应用，也不会发送登录文件。

```powershell
$portal = Get-Credential
$since = [DateTimeOffset]::UtcNow
# 在 Xbox 冷启动一次，使用手柄登录、播放、定位并返回详情，保持应用前台。
& ./tools/harness/integration/Get-XboxEvidence.ps1 -Console $env:NOIRA_XBOX -Credential $portal -LayoutDirectory $layout -Since $since
```

脚本通过 HTTPS 读取 Device Portal 包清单。只有开发机使用自签证书且已独立核实地址和设备时，才加 `-TrustDevelopmentConsole` 跳过本次证书校验。清单中的包名、版本、架构、发布者标识必须与候选匹配。匹配后只读该包 LocalState 中的进程诊断，要求唯一一次新启动，核对 PID、版本、启动标识和连续序号。原始事件仅在内存中处理，报告仅含核对结果、候选清单摘要和事件计数。

门户清单不能证明机上文件逐字节一致，日志也不能证明手柄输入和最终画面。即使读到完整事件，结果仍为 `input=assisted`、`status=unverified`，退出码 2。缺包、权限不足、日志轮转或多次启动时查看 `reason`。完整 Windows 回归和 Xbox 辅助验证分别报告。

[本地定位实验](../seek/SeekComparison.md)保留独立临时 Emby 及 PC Debug 专项能力。历史 Xbox 定位记录仅用于离线对照。
