# 界面与手柄验收

[文档首页](../README.md) · [设计系统](../DESIGN.md) · [真实样本](private/README.md#界面样本) · [Xbox 播放](../native-playback-smoke-tests.md)

用真实 Emby 会话验证受影响的路径。桌面先用方向键、Enter 和 Esc 走通，再用 Xbox 十字键、摇杆、A 和 B 复测。不要用鼠标替代焦点移动。设备、媒体或服务器缺少条件时记录未测。

## 操作与预期

| 路径 | 检查点 |
| --- | --- |
| 登录 → 首页 | 地址、协议、端口和凭据可达。软键盘不遮挡编辑位置。错误后可重试，已有会话可恢复 |
| 首页 → 媒体库 → 详情 → 返回 | 一次按键只移动一次，长按可控。返回恢复原条目和滚动位置。刷新后条目消失时焦点落到可见目标 |
| 继续观看 | 左右切换影片，A 或 Enter 续播，X 或 I 打开详情。核对按键与[用户说明](../../README.zh-CN.md#开始使用)一致 |
| 导航与搜索 | 进入和关闭菜单后能恢复焦点。输入、清空、无结果、网络失败和重试都能继续操作 |
| 详情 → 播放 → 返回 | 核对实际片源、章节、音轨、字幕和起播位置。返回逐层关闭菜单和播放控件，最终回到原页面 |
| 设置与其他媒体库 | 只验证实际可用的功能。确认取消操作可恢复焦点，空内容和不支持的媒体有可见退路 |

## 画面检查

在电视观看距离检查安全区、长标题、窄窗口、首屏密度和焦点对比度。覆盖亮图、暗图、无图和多版本条目。检查焦点放大时无裁切、遮挡或布局跳动。实播时检查字幕、OSD 和弹层的重叠。截图仅留本地。

## 界面卡死回归

视频继续播放时 UI 线程仍可能失去响应。在仓库根目录用 PowerShell 运行以下桌面检查。确认本轮播放检查成功后再读取本轮产物，避免沿用旧结果。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Test-NoiraModernPlaybackQuality.ps1 `
  -Configuration Debug -Platform x64 `
  -ManifestPath docs\qa\playback-quality-reference-manifest.example.json `
  -CaseId w3c/ui-freeze-regression-sintel -Purpose ui-responsiveness `
  -DurationSeconds 120 -WaitSeconds 180 -RequireQualityPass -KeepRunning
if ($LASTEXITCODE -ne 0) { throw '播放检查失败，请先检查本轮报告。' }

Start-Sleep -Seconds 15
$command = Get-Content docs\qa\private\modern-aot-playback-check-command-summary.local.json -Raw | ConvertFrom-Json
$gate = Get-Content docs\qa\private\modern-aot-playback-check.local.json -Raw | ConvertFrom-Json
powershell -NoProfile -ExecutionPolicy Bypass -File tools\Test-NoiraUiResponsivenessEvidence.ps1 `
  -WatchdogLogPath (Join-Path $command.localState 'ui-responsiveness.log') `
  -QualityReportPath $gate.capturedReportPath `
  -MinimumHealthySeconds 120 -MinimumPostReportHealthySeconds 10
```

Xbox 上登录后浏览至少 15 分钟，完成三次浏览与原生播放往返。每次测试暂停、恢复、跳转、轨道菜单、停止和返回。至少一次自然播完后在一秒内操作控件。核对看门狗窗口、播放终态和实际响应。发生卡死时先保留本地转储，区分 UI 线程阻塞、网络超时和解码失败。
