# Xbox 通过局域网 Emby 的应用集成回归

这条路径使用普通应用入口、正式 Web 资源、Release 原生播放 DLL 和有测试驱动的 Debug NativeAOT 应用层。单独的 `Noira.XboxIntegration` 包不含影片、服务器地址或账号。它不会注册 PC 包，也不会覆盖主机上的日用包。

比较不同片源和关键帧距离时，使用[定位恢复对照](../seek/SeekComparison.md)。

## 复跑

先完成 [Windows 集成测试的片源初始化](README.md)。维护者自己配置来源。首次配置前确认 Emby 的使用条款。Xbox 进入开发模式，使用能从主机访问 PC 上 Emby 的可信专用局域网。请按顺序运行 PC 和 Xbox 的 Emby 测试。本机两套 Emby 实例同时启动时出现过启动失败。PC 端需允许 Emby 在专用网络入站。脚本不修改系统防火墙。只在自有测试设备上使用，临时测试服务通过 HTTP 传输，结束后关闭。下列示例在仓库根目录使用 PowerShell 7，环境变量分别是主机和 PC 的局域网 IPv4 地址。

先构建启用版，只有复核纯 DV5 拒绝路径时才需要第二个关闭版。每次部署新版本都应大于已安装版本。已有相同源码的 Release 和 Debug 发布产物时可加 `-SkipBuild`。

```powershell
$integration = './tools/harness/integration'
& "$integration/New-XboxIntegration.ps1" -Revision 11
& "$integration/New-XboxIntegration.ps1" -Revision 12 -DisableDv5
& "$integration/Start-XboxEmby.ps1" -Console $env:NOIRA_XBOX -Address $env:NOIRA_PC -Movie $env:NOIRA_TEST_MKV -Category dv
```

选择大于 100 秒、视频类别已知的本地 MKV。类别可选 `dv`、`sdr`、`hdr`，省略 `-Movie` 时使用本机 Emby 固定样片。启动器复制并核验固定片段的哈希。它先在回环地址初始化临时实例，再将主机地址加入本地子网配置，保持远程访问关闭。使用新的非管理员账号进行播放。默认端口 18942，可通过 `-Port` 配置。等待 `Ready for console`，在另一个 PowerShell 终端运行以下命令。将 `$session` 设置为启动器打印的 SessionFolder 名称。仅在确认开发机地址与自签证书后使用 `-TrustDevelopmentConsole`，它对本次 Device Portal 请求跳过证书检查。

```powershell
$integration = './tools/harness/integration'
$session = Read-Host 'SessionFolder'
$options = @{
    Console = $env:NOIRA_XBOX
    HostIp = $env:NOIRA_PC
    SessionFolder = $session
    Credential = Get-Credential
    TrustDevelopmentConsole = $true
}
try {
    & "$integration/Test-XboxIntegration.ps1" @options -Revision 11
    & "$integration/Test-XboxIntegration.ps1" @options -Revision 12 -ExpectDisabled
} finally {
    New-Item -ItemType File -Path ".private/integration/$session/stop" -Force
}
```

服务最多运行约 25 分钟。确认测试服务退出后可删除本次独立会话文件夹，在 Device Portal 卸载 Noira Xbox Integration。首次安装会先启动一次创建 LocalState。测试脚本通过 Device Portal 传入一次性启动文件，应用读取后立即删除。测试注入原生搜索键盘的返回文本和手柄按键。登录调用、搜索结果、详情页点击、WebBridge、选源、播放、停止上报和续播使用应用自己的逻辑。没有验证真实键盘输入、物理手柄、电视音响、色准或完整 Release 包。

每次在 `.private/integration/fixture-<attempt>.log` 留下原始记录，可用 `node tools/harness/integration/check-console.mjs <日志路径> enabled <类别>` 复核，关闭版用 `disabled`。主机只评估原生计数和页面行为。PC 外部音视频观察器不可用，不能把主机结果填入 PC 观察报告。DV5 正向要求纯 Profile 5、硬解、活动的 10 位 PQ RGB 输出、三个连续采样窗口、每秒至少 23 帧、合并定位、两次进度上报、返回焦点和续播时钟推进。负向必须明确识别不支持的纯 DV5 并拒绝打开，不能有播放采样。

## DV5 历史实机记录

本机维护的《危笑 2》约 224 秒片段，HEVC 3840×1920、23.976 fps、Profile 5、兼容 ID 0、E-AC-3。Xbox 未装入本地片段，通过局域网连接真实 Emby。启用版走视频处理器，10 位 PQ BT.2020 RGB 交换链，HDR 激活。两次设备截图分别看到正常播放页和约 73 秒的续播画面。截图没有验证电视最终输出。

| 轮次 | 点击到首次采样 | 最长呈现间隔 | 首次按键到定位结束 | 原生恢复 | 首帧偏差 | 重播请求 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 截图 | 3195 ms | 156.3 ms | 1642 ms | 816.1 ms | 32 ms | 73.03 s |
| 无截图 | 3043 ms | 113.3 ms | 1686 ms | 839.1 ms | 24 ms | 72.97 s |
| 启动文件修正后重发 | 3046 ms | 138.5 ms | 1637 ms | 816.6 ms | 34 ms | 72.98 s |
| 修正后完整自动运行 | 2635 ms | 138.3 ms | 1612 ms | 773.0 ms | 12 ms | 72.98 s |

每轮采样约 61 秒。三个窗口的非预滚丢帧均为零。每次定位按目标丢弃 61 或 62 帧预滚，预滚耗时约 725 至 780 ms。该阶段包含读取与解码，不能单凭这个计时区分网络、解码和 Dolby 处理。最后一轮从首次方向键输入到完成还包含约 0.84 秒的按键与合并等待。不能把首次采样耗时当作首帧耗时。

关闭构建在同一条目上明确返回 `DolbyVisionUnsupported` 和 `open-failed Failed`，无播放计数。部署目录中两版 Web 资源相同，各自原生 DLL 与对应 Release 布局哈希一致。首次将 PC 输入驱动直接用于 Xbox 时出现 `search-edit-failed`，另一次启动配置错误没有冷启动记录，均不作为通过依据。未覆盖整片、断网恢复、物理按键、电视色准、原生 Dolby Vision HDMI 输出和商店审核。

## 公共预滚调整后的实机回归

使用同一六源 Emby 会话中的纯 DV5 片段。先测新版，再切回全深度预滚诊断构建。两组使用同一 Debug 应用主机和相同 Web 资源，原生库为 Release。测试顺序、局域网读速和系统调度都会影响单轮数字。每轮都复核搜索、详情、播放、暂停、恢复、右右左合并为一次定位、两次停止上报、返回焦点和真实进度续播。

| 构建 | 点击到首次采样 | 按键合并等待 | 首次按键到定位完成 | 原生恢复 | 落点偏差绝对值 | 最大呈现间隔 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 新版 1 | 3948 ms | 839 ms | 1159 ms | 316.3 ms | 34 ms | 90.5 ms |
| 新版 2 | 3958 ms | 825 ms | 1147 ms | 319.3 ms | 22 ms | 95.2 ms |
| 原策略 1 | 4063 ms | 835 ms | 1640 ms | 800.4 ms | 34 ms | 103.9 ms |
| 原策略 2 | 3968 ms | 830 ms | 1616 ms | 781.8 ms | 32 ms | 126.3 ms |

新版两轮的按键到完成均值为 1153 ms，原策略为 1628 ms。合并等待没有调整。四轮在播放、恢复、定位后三个窗口均达到 23 fps，预滚之外均未丢帧。均走视频处理器，10 位 PQ BT.2020 RGB 输出激活。较早的一轮候选与编译任务并行，点击到首次采样 4014 ms，定位恢复 332 ms，三个窗口也通过。上述计时更短的历史首次采样数据来自另一批运行，本轮没有拆分冷启动或验证电视最终显示。详见[六源对照与分段计时](../seek/SeekComparison.md)。
