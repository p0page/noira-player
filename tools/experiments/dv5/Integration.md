# Windows 上的 DV5 与 Emby 集成回归

这条测试启动真实的本地 Emby 和常规 Noira Debug 应用。包标识为 `Noira.DV5.Integration`，与日用包和 Xbox 循环实验包分开。它通过应用的 Emby 客户端自动认证，使用内存会话，不覆盖手动登录表单与凭据库。Web 搜索、详情页、选源、播放请求、原生播放图和进度上报走应用现有路径。手柄事件由测试驱动注入，音视频输出由现有的外部观察器采样。

## 准备

按照[开发流程](../../../docs/development-workflow.md)配置 Windows x64 构建环境和 Web 依赖。需要 PowerShell 7、Windows PowerShell、FFmpeg、支持 HEVC 硬解与 Dolby 处理的系统、已开启 HDR 的桌面和可用音频输出。测试期间保持会话解锁、窗口可见。桌面关闭或 UWP 被挂起时不计通过。使用可管理测试包回环豁免的账户。

本分支尚未包含并行开发的本地 Emby 工具。将 `-EmbyToolsDirectory` 指向含有 `Initialize-EmbyLab.ps1` 和 `emby-server.mjs` 的可信 Noira 检出目录下的 `tools/harness`。合入同一个工作树后可省略该参数。初始化器在 `.private/dv5/integration` 下使用独立副本，将媒体库类型限定为电影，使普通搜索可以找到条目。它会校验适配所依赖的配置项，不改原媒体库。不要把副本、登录信息、影片、报告或设备日志提交到 Git。

在仓库根目录运行。先阅读并自行决定是否接受 [Emby 条款](https://emby.media/terms) 和[隐私政策](https://emby.media/privacy)。以下示例假定已接受。环境变量指向维护者指定的本地纯 Profile 5 文件和工具目录。选择连续有画面变化和声音的段落，起点之后至少剩余 224 秒。

```powershell
$dv = './tools/experiments/dv5'
& "$dv/Initialize-Integration.ps1" -EmbyToolsDirectory $env:NOIRA_EMBY_TOOLS -MediaPath $env:NOIRA_DV5_SOURCE -StartSeconds 760 -AcceptEmbyTerms
& "$dv/Register-Integration.ps1"
& "$dv/Test-EmbyIntegration.ps1"
```

初始化仅在首次配置或更换素材时执行。默认端口 18932，可在首次初始化传入 `-Port`。每次运行都会验证服务器进程、样片 Range 响应、条目与媒体源身份。测试包只读取单次用户保护的本地登录数据。测试脚本退出时关闭专用服务器并撤回本轮添加的回环豁免。修改代码后重新注册，只有已经编译过完全相同版本时才使用 `-SkipBuild`。

## 对照与验收

同一条目在显式关闭的对照构建中必须被明确拒绝。再次注册启用版即可回到上面的正向测试。

```powershell
& "$dv/Register-Integration.ps1" -DisableDv5
& "$dv/Test-EmbyIntegration.ps1" -ExpectDisabled
node --test tools/harness/dv5-integration.test.mjs
# 分别填入上面两次命令输出的 Attempt 编号
node tools/experiments/dv5/check-integration-pair.mjs '启用版编号' '关闭版编号'
```

- 正向沿用 [remote-evidence.mjs](../../harness/remote-evidence.mjs) 的起播、暂停、继续、右右左合并定位、首帧、返回详情、断点重播和外部音视频检查。额外要求 HEVC 纯 Profile 5、兼容 ID 0、硬解、活动的 10 位 PQ BT.2020 RGB 交换链、两次停止上报成功。必须有验证通过的视频处理器，或每次均有明确的 RGB 着色器缩放记录。
- 负向要求相同登录和选源路径、`DolbyVisionUnsupported`、`open-failed Failed`，且没有呈现记录。原始播放报告保留失败状态。仅外层对照检查会将符合预期的拒绝记为 `unsupported`。
- 按命令输出的尝试编号查找 `artifacts/harness/<attempt>.json`。配对检查还要求两次尝试编号不同、选源指纹和 Web 文件一致、原生 DLL 指纹不同。挂起、观察器无输出、缺失回执和普通打开失败均不能证明正向通过。

## 本次实测

本机维护的《危笑 2》片段约 224 秒，3840×1920、23.976 fps、HEVC Profile 5、E-AC-3。首次应用内起播暴露了本机视频处理器不支持 RGB10 PQ 同色彩空间缩放的问题。启用版复用现有着色器只做缩放，保留 PQ 编码，不二次映射。该路径仅在 DV5 构建可用。

修复后三次 Windows 实机运行通过原有远程播放检查。后两次还通过了明确区分缩放路径的新检查，并各自与关闭版通过配对核验。第二次运行的播放、继续、定位后三段分别采样 35.45、11.82、14.90 秒，非预滚丢帧均为 0，最长呈现间隔 89.9 ms。目标 58.580 秒，首帧 58.547 秒，原生恢复 68.6 ms。从首次方向输入到定位完成共 868 ms，包含按键合并等待。停止和重播请求均为 74.23 秒，重播时音视频时钟与外部输出均推进。重新初始化并核对片段哈希后，第三次运行三段非预滚丢帧仍为 0，最长间隔 89.8 ms，定位偏差 29 ms，原生恢复 111.1 ms，断点仍为 74.23 秒。默认关闭构建在同一素材上两次按预期拒绝。

此结果只覆盖本机 Debug 包、回环网络与 HDR10 输出。没有验证整片、网络故障、绝对色准、原生 DV HDMI 信号、完整 Release 包运行。Xbox 普通应用经 Emby 的实测见[主机集成回归](XboxIntegration.md)。[Xbox 实验包记录](Xbox.md)使用独立入口和包内片段，不能替代普通应用的集成验收。
