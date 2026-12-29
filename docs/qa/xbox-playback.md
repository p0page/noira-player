# Xbox 原生播放与 HDR 验收

[文档首页](../README.md) · [软件评测](playback-core-quality-validation.md) · [界面与手柄](design-conformance-checklist.md) · [播放回归](playback-regressions.md)

使用同一应用包、主机和电视，先测 SDR，再测 HDR10，最后返回 SDR。记录提交或包版本、系统版本、主机显示设置、电视信号信息、应用播放信息及未测项。Windows 测试只能覆盖桌面链路。

## 直放与交互

1. 登录并从媒体库开播，确认 Emby 使用原文件直接播放。分别测试 1080p H.264 SDR、4K HEVC SDR 和 4K HEVC Main10 HDR10。
2. 检查首帧、音频输出、暂停恢复、快进快退和音画同步。多版本影片切换后应延续播放位置。多音轨影片切换后同时确认目标轨和实际声音。
3. 暂停后切换到可听出差异的另一条音轨。切换完成时仍应暂停，按一次继续后新音轨可听，画面和进度都继续推进。分别记录 HDMI 输出模式和实际扬声器布局。
4. 用已知出现时间的文本字幕和位图字幕测试启用、切换、跳转和关闭。核对位置、时序和旧字幕残留。用[外挂字幕样本](subtitle-encoding/README.md)复核暂停时更改编码，HDR 下单独确认字幕合成。
5. 分别测试自然结束、提前返回、播放失败、挂起和恢复。检查分辨率、刷新率、HDR 状态与浏览焦点。回读服务端播放进度，区分已发送和已保存。

开播头几帧停顿时，对照[HDR 开播记录](xbox-hdr-startup.md)检查显示模式切换和画面提交。播放一段时间后遇到断流时，对照[Series X 预读实验](xbox-read-ahead.md)检查吞吐、可用内存与消耗速度。

画面播放流畅、对白和口型仍有偏差时，参考[电视回传音响的同步排查](xbox-av-sync.md)。分别记录播放器时钟差和电视、音响的实际输出，比较跳转前后的连续片段。

## 选择显示模式

排查 HDR 时分别核对 HDMI 模式请求、交换链色彩空间和电视实际信号。可对照 Kodi 的 [HDMI 模式选择与 EOTF 请求](https://github.com/xbmc/xbmc/blob/f0232910490189b97717bc5d309aec2e5751d6d3/xbmc/windowing/win10/WinSystemWin10.cpp#L317-L361)和 [DXGI 色彩空间设置](https://github.com/xbmc/xbmc/blob/f0232910490189b97717bc5d309aec2e5751d6d3/xbmc/rendering/dx/DeviceResources.cpp#L1330-L1351)。前一个调用成功，仍需检查后两项。

- 根据实际流和解码帧的色彩信息判断输出。Emby 结构化元数据可用于打开前提示。文件名、片源名称和展示标题不能决定显示模式。
- 只从系统返回的 HDMI 模式中选择。HDR10 同时要求 BT.2020 和 ST 2084。优先保持当前输出分辨率，再按帧率匹配刷新率。仅在同分辨率无可用模式时考虑其他分辨率。
- 电视拒绝电影刷新率时，用原刷新率重试 HDR10。切换前保留完整显示模式。首帧重新判断 HDR 状态，停止或异常退出时恢复。
- 对照输入与输出 DXGI 色彩空间、交换链格式、`CheckVideoProcessorFormatConversion()` 或等价结果，再确认电视实际信号。10 位交换链本身不能证明 HDR 已开启。

| 片源和环境 | 验收目标 |
| --- | --- |
| SDR BT.709 | 输出 `RGB_FULL_G22_NONE_P709`，不残留 HDR 或偏色 |
| HDR10，兼容显示模式 | HDR 已激活，交换链为 `R10G10B10A2_UNORM`，输出 `RGB_FULL_G2084_NONE_P2020`，电视确认 HDR10 |
| HDR10，强制 SDR 或无兼容模式 | 检查色调映射、告警及 SDR 输出，不能显示 HDR 已开启 |
| Dolby Vision 且存在兼容 HDR10 基础层 | 核对实际基础层与 HDR10 回退结果。不能宣称原生 DV 输出 |
| 纯 DV Profile 5，无兼容基础层 | 默认开启 DV5。首播和续播都需核实真实 Profile 5、硬解与 PQ RGB 输出。缺少扩展或显示证据时记未验证。仅显式 `-DisableDv5` 审核预案应拒播，不能静默换源 |

优先检查 FFmpeg 流和数据包中的 `AV_PKT_DATA_DOVI_CONF`、profile、compatibility ID 和基层标志。混合源需逐条验证。分别记录解码、输出链路和实机显示。不能从 PQ RGB 样本推断 HLG 转换或 DV 直通。
