# Xbox 原生播放链路 DV5 实验

提供默认启用 DV5 的应用、关闭对照和开发机专用 Noira.DV5.Lab。Windows 独立探针的复跑方法见 [README](README.md)。

Windows 普通应用走本地 Emby 的集成回归见 [集成测试](Integration.md)。

Xbox 上从普通应用搜索到断点重播的验证见[主机集成回归](XboxIntegration.md)。

## 复跑

在仓库根目录用 PowerShell 7 运行。开发环境见[开发流程](../../../docs/development-workflow.md)。将获准使用的本地 MKV 片段放在 `.private/dv5/sample.mkv`，或通过 `-SamplePath` 指定文件。当前 Xbox 循环检查基于 3840×1920、24000/1001 fps、HEVC Main 10、DV Profile 5、兼容 ID 0、有逐帧 RPU 和音轨的约 32.6 秒片段。其他规格未经验证。需要 ffprobe。脚本检查首视频包的关键帧标志、尺寸和帧率，用首视频包 PTS 减去容器起点作为实验回跳目标，不重编码。

```powershell
pwsh -NoProfile -File tools/experiments/dv5/New-XboxLab.ps1 -Revision 18
```

每次选用比设备已安装版本更高的新修订号。脚本使用项目的 Release x64 发布和布局检查，并使用临时开发证书签名。布局和包含原片的包保留在 `.private/dv5/`。仅在已完成相同代码的 Publish 后使用 `-SkipBuild`。在授权测试机的 Device Portal 安装生成的包，启动 Noira DV5 Lab。不要分发带片源的包、截图或设备日志。X 键控制信息层。Y 键显示不经过 Dolby 处理的白、红、绿、蓝参照色块。

### 比较画面与性能

在同一台 Xbox 上，先用 `-CompareRgb` 单独打一个包，再用更高的版本号打一个不带该参数的包。只有前者会运行两份转换器，使用同一帧 P010、同一 RPU 和时间戳，以 16 像素间距比较缩放前的 RGB10。查看 LocalState 的 `dv5-rgb.log`，每帧应有 28,800 个采样点，完整对照为 36 帧。缺少记录时不判通过。对照包的同步读回耗时不能纳入性能测试。性能包的 `dv5.log` 开头必须为对应修订号且 compare=False，每次运行都会覆盖上次日志。

在 PC 使用相同样片复测。每种输入方式单独测量 720 帧，再在独立进程分别读回 240 帧比较按时间排序的像素指纹。计时包含同步等待，不含交换链、音频或电视输出。

```powershell
pwsh -NoProfile -File tools/experiments/dv5/Test-Dv5.ps1 -BenchmarkClip .private/dv5/sample.mkv -Frames 720 -CheckAppContainer
```

### 隔离方式

常规构建和注册默认开启 DV5，使用原清单。关闭对照与商店候选包在构建和布局两步均传 `-DisableDv5`。直接使用 MSBuild 时可传 `/p:NoiraEnableDv5=false`。验证脚本的 `Default` 名称仍表示关闭对照。不要用开发包做商店提交。

| 用途 | 参数 | App 输出目录 | 包标识 | Dolby 扩展 | 实验入口与读回 |
| --- | --- | --- | --- | --- | --- |
| 关闭对照与商店候选包 | -DisableDv5 | bin/Modern | NoiraPlayer.App | 无 | 无 |
| 默认播放 | 无 | bin/Dv5 | NoiraPlayer.App | 有 | 无 |
| 实机测试 | New-XboxLab.ps1 内部传 -Dv5Lab | bin/Dv5Lab | Noira.DV5.Lab | 有 | 有 |

正常应用的两个版本共享包标识。请用独立目录做只读验证，以免覆盖已安装应用。下面按两种配置生成 Release x64 NativeAOT 布局，只验证，不注册。脚本检查布局里的包标识、原生 DLL 的扩展入口与拒绝信息、实验日志标记、可执行文件中的自动播放入口和残留媒体。此检查不能代替商店认证。

```powershell
foreach ($mode in 'Dv5', 'Default') {
    $options = @{ EnableDv5 = ($mode -eq 'Dv5') }
    $layout = Join-Path $PWD ".private/dv5/$mode-$([guid]::NewGuid())"
    & ./tools/Build-NoiraModernUwp.ps1 -Configuration Release -Target Publish @options
    & ./tools/Register-NoiraModernUwp.ps1 -Configuration Release -Candidate -SkipBuild -ValidateOnly -LayoutDirectory $layout @options
    & ./tools/experiments/dv5/Test-BuildIsolation.ps1 -LayoutDirectory $layout -Mode $mode
}
```

[DolbyVision 模块](../../../src/NoiraPlayer.Native/Media/DolbyVision/)只在 NOIRA_ENABLE_DV5 下进入播放器。仅处理 Profile 5、兼容 ID 0、有基础层和 RPU、无增强层的输入。保留其他规格既有决策。尺寸、宽高比、帧率和时长取自视频帧及流。转换前检查 D3D11、P010 和逐帧 RPU，缺失元数据、扩展或输出协商失败时明确报错，避免用普通 YUV 路径解释 DV5。扩展就绪后原生观测值为 DolbyVisionProfile5，不把源标成带 HDR10 兼容层。源描述的静态策略仍然保守，无法提前保证某台设备具备扩展。

NOIRA_DV5_LAB 单独控制自动起播页、比较器和分段计时。应用和原生库均隔离编译目录，实验包从正式清单派生专属标识。两个探针共用扩展协商、RPU 传递和纹理复制。播放器仍使用原有解码线程、双向栅栏、音频时钟、帧调度、HDMI 决策与缩放。

## 边界

- 自动起播页直接调用 NativePlaybackEngine，使用正式 PlaybackGraph 的独立 D3D11 解码、音频时钟、丢帧、HDR 模式选择、视频处理器缩放及 Present。片源位于应用包内，绕过登录、Emby 路由、网络、正式播放页和上层恢复逻辑。
- 逐帧将 RPU 和 P010 纹理送给系统 dvhe.05 扩展，再将 RGB10 PQ 输出送给现有视频处理器。源没有 HDR10 基础层。未进入 HDR 时向扩展请求 BGRA8 sRGB 输出。该路径仅完成 PC 探针对照，尚未用 SDR 电视验证。系统报告 HDMI 已切换与电视实际进入 HDR 需分别记录。
- 从设备 LocalState 读取 `dv5.log` 和 `dv5-stages.log`。前者的成对时间为中位数和 P95，单位毫秒。每次回跳后重新计数，不能累加同轮快照。后者是连续 24 个渲染帧的平均调用耗时，最多 80 组，包含同步等待。每轮按 pass 分组，先检查播放时间与音频时钟是否推进。不要将此实验当作 Emby 端到端质量矩阵通过记录。

## Xbox 真机实测

1.0.0.4 首轮在媒体时间 29.5 秒采样到 693 帧硬解、222 帧呈现、471 帧丢弃。系统报告 23.98 Hz、HDR active、RGB_FULL_G2084_NONE_P2020。渲染中位数 134.41 ms，Present 中位数 0.55 ms。第 4 至第 9 组的 ProcessOutput 每帧平均耗时在 132.4 至 134.8 ms 之间，同期缩放约 2 至 2.5 ms。单帧预算 41.7 ms。此结果仅定位到同步调用边界，不能区分扩展内部计算、驱动等待与设备资源限制。测试未验证色彩精度或电视端的 HDR 提示。

### 调用路径对照

1. Windows 同一段视频的 720 帧离线计时中，直接传双设备共享数组切片约 12.74 ms，同设备解码约 5.67 ms，双设备解码加本地纹理复制约 2.67 ms。另行读回的 240 帧时间戳和采样指纹逐帧一致。
2. Xbox v6 维持默认设备标志、双设备解码、栅栏、RPU 和输出规格。前 14 秒传入共享数组切片，ProcessOutput 的 24 帧分组均值为 85 至 134 ms。改用渲染设备本地的单层 P010 纹理后，稳定区间约 2.5 至 4 ms。复制使用 CopySubresourceRegion，保留原始位深与分辨率。没有对内容做预缩放。这个对照将主要差异定位在扩展的输入纹理路径，没有确认驱动或扩展内部的具体等待机制。
3. Xbox v8 用同一帧同时测两份效果输出，36 帧共 1,036,800 个 RGB10 采样点，差值全部为零。该验证只覆盖采样位置和当前样片。屏幕最终输出仍需实机观察。
4. Xbox v11 关闭对照读回。第一轮 29.7 秒呈现 694 帧，起播丢 5 帧。第二轮 30.6 秒呈现 720 帧，丢 0 帧，帧间隔中位数 41.67 ms，P95 48.20 ms。第三轮跳到零点后卡住，仅解码一帧且没有渲染，音频队列耗尽。不得将此轮算成通过。旧实验包也出现过回跳等待。

电视曾出现一次包含白字的整体偏绿，照片计数与原始路径的回退包吻合。相同程序重新运行后用户确认画面和白字正常，v11 也确认颜色与流畅度正常。没有证据把异常归因到某个 HDMI 设备。若复现，先同步记录电视照片、设备截图、版本、播放秒数、呈现与丢帧计数和色块，再改变显示模式。

### 实验页回跳修订 v13

本样片的音轨从 0 开始，首个视频关键帧在 72 ms。v13 让实验页从包内 loop-start.txt 读取探测得到的目标，使用同一 SeekAsync 接口。PC 上用相同 FFmpeg 动态库反复解封装时，目标 0 和 72 ms 都能拿到首个视频包。这只能验证解封装行为，没有证明原卡顿来自索引或某个特定模块。

Xbox 保持独立解码设备、3840×1920 P010 输入和 23.98 Hz HDR10。按每 24 帧一组计算，ProcessOutput 分组均值的中位数从 v4 的 133.26 ms（17 组）降至 v13 的 3.88 ms（80 组）。这是同步调用返回时间，包含等待，不等于 GPU 内核执行时间。应用仍按正式画布尺寸输出，未把片源预缩放。首轮 29.6 秒显示 691 帧，冷启动时丢 7 帧。第 2 至 4 轮分别显示 676、676、678 帧，均为 0 丢帧，帧间隔中位数 41.49 至 41.60 ms，P95 48.06 至 48.60 ms。进入第 5 轮时已连续 4 次落在 720000 ticks，未复现等待。后续仍出现个别约 90 至 94 ms 的呈现间隔。每轮在片尾前几秒重新定位，这组短片循环不验证自然播完、外部服务器、整片稳定性或通用零点 seek。

### 首帧优化与回归检查

- PC 复测每条路径 720 帧。双设备共享切片、单设备、本地纹理复制的 ProcessOutput 平均值分别为 12.68、5.52、2.62 ms。PQ 的 240 帧三路采样指纹和时间戳一致。SDR 的 120 帧共享与复制路径也一致。
- v14 在启动音频前协商扩展，本次首轮丢 3 帧。v15 在播放时钟启动前完成首帧转换，缓存与解码帧生命周期绑定，仍由原有调度决定呈现时机。定位时作废缓存并在下一次输入前刷新转换器。
- Xbox v15 冷启动后 30.6 秒呈现 721 帧，随后完成 5 次回跳。所有采样点累计丢帧数均为 0。完整轮次的帧间隔中位数 41.22 至 41.65 ms，P95 为 48.45 至 50.52 ms。最长间隔 100.5 ms，零丢帧也可能出现不均匀的呈现。ProcessOutput 的 80 组均值中位数约 3.57 ms。
- Xbox v16 使用相同原生 DLL 和读回标记。两个转换器在 36 个时间戳的 1,036,800 个缩放前 RGB10 采样点上逐点相同。读回引起的明显降速仅出现在对照阶段。不能据此证明全画面绝对色准。
- Xbox v17 关闭读回，原生 DLL 与 v15、v16 逐字节一致。30.6 秒呈现 722 帧，接下来三轮分别呈现 676、674、675 帧。这四轮均为 0 丢帧，首轮最长间隔 95.1 ms，三次回跳都落在 720000 ticks。ProcessOutput 的分组均值中位数约 3.59 ms。

从相应版本的 LocalState 分别取出两个日志，保存在私有目录。下列检查只用于本规格短片。性能检查要求至少三轮完整播放、每轮至少 28 秒、每秒至少 23 帧、零丢帧、音视频持续推进、回跳到首关键帧、独立硬解与 HDR10 输出。检查保留最后一轮快照，只有进入下一轮才算上轮已完成。信息层每两秒采集一次，日志最长十分钟。复跑时将示例修订号换成实际版本。

```powershell
node tools/experiments/dv5/check-xbox.mjs rgb .private/dv5/evidence/rgb-v16.log
node tools/experiments/dv5/check-xbox.mjs playback .private/dv5/evidence/dv5-v15.log 15
```
