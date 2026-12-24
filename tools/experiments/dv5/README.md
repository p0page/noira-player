# Dolby Vision Profile 5 独立验证

在 Windows x64 上，Noira 的读取、FFmpeg 解封装、D3D11VA 硬解与双设备共享纹理能把纯 DV5 送到 Dolby Vision Extensions。扩展可以返回两类可读的 RGB 纹理。独立探针无需注册播放器包。常规构建默认启用 DV5，商店候选包与关闭对照仍拒绝纯 DV5。

Xbox 上复用正式播放图的试验见 [Xbox 实测和复跑](Xbox.md)。下文所说的独立探针是 Windows 控制台进程。

Windows 普通应用走本地 Emby 的集成回归见 [集成测试](Integration.md)。

## 复跑

需要 x64 MSVC、Windows SDK、项目已还原的 FFmpegInteropX.UWP.FFmpeg、Node、支持 DV 的 ffmpeg CLI、HEVC Video Extensions、Dolby Vision Extensions 和支持 HEVC Main 10 的 GPU。HEVC 扩展用于系统对照组。实验没有卸载扩展验证最小依赖。按[本地 Emby 实验室](../../../docs/qa/local-emby-lab.md)的办法准备带首条 HEVC DV5 视频流的固定 MKV 样片，保留至少 720 帧。运行时使用已初始化的独立服务器，先关闭其他使用该服务器的任务。

```powershell
pwsh -NoProfile -File tools/experiments/dv5/Test-Dv5.ps1 -Emby -Frames 720 -CheckAppContainer
```

默认选取本机 `.private/emby/catalog.local.json` 中首个 `media.dv = 5` 的样片。没有目录索引时用 `-Sample <64位SHA256>` 指定已固定的样片。脚本核对文件摘要和流内 DV 配置。省略 `-Emby` 时，共享设备组也读取本地文件。省略 `-CheckAppContainer` 时，只构建桌面实验。该开关额外检查 Windows 应用 API 分区下的编译与链接，不部署包。

结果在 `.private/dv5/<本次运行>/summary.local.json`。对照组临时 MP4 由同一条视频流无重编码封装，结束时清除。工具只输出采样统计，禁止把本地片名、原始文件、私有地址和凭证写进仓库。实验不向正式播放质量矩阵写入通过记录。

## 验证方法

| 组别 | 输入和解码 | 验证点 |
| --- | --- | --- |
| ffmpeg | 本地 MKV，项目 FfmpegMediaSource，FFmpeg D3D11VA | 解码和扩展共用设备，直接包装 P010 纹理数组切片 |
| shared | 本地 Emby 静态 Range，经现有实验代理和 Windows AVIO，再经 FfmpegMediaSource | 项目 D3D11SharedDecodeBridge 跨设备共享 P010，双向 GPU 栅栏，无静默回退 |
| reference | 相同 HEVC 流封装为 MP4，系统 MF Source Reader 解码为 P010 | 使用系统解码器转交的元数据，与自行构造的输入比较 |

三组使用同一 Dolby 渲染扩展。它们可以检验 FFmpeg 交接是否与系统路径一致，不能用作互相独立的 Dolby 色彩标准。每帧先检查纹理设备、尺寸、格式、输入输出时间戳及顺序，然后读回纹理，每隔 16 像素沿两轴采样 RGB。3840 × 1920 每帧共 28,800 点。比较 64 位指纹与各通道均值，按相对首帧时间比较节奏，允许重封装带来至多 1 ms 的时间量化误差。要求所有帧采样一致，画面也要有变化。输出的黑帧数针对采样点全零，不能判断剧情是否应为黑场。

### 关键接口

1. 通过 [MFTEnumEx](https://learn.microsoft.com/en-us/windows/win32/api/mfapi/nf-mfapi-mftenumex) 枚举 `MFT_CATEGORY_VIDEO_RENDERER_EFFECT`。筛选 P010 和 [dvhe.05 配置项](https://learn.microsoft.com/en-us/windows/win32/medfound/mft-enum-video-renderer-extension-profile)，通过 IMFActivate 获取 IMFTransform。无需手工加载 DLL。
2. 通过 DXGI 设备管理器传入渲染设备，协商 [MF_MT_VIDEO_RENDERER_EXTENSION_PROFILE](https://learn.microsoft.com/en-us/windows/win32/medfound/mf-mt-video-renderer-extension-profile)。按实际媒体类型选择 sRGB / BT.709 的 BGRA8 或 PQ / BT.2020 的 RGB10，不能依赖枚举序号。
3. [MFCreateDXGISurfaceBuffer](https://learn.microsoft.com/en-us/windows/win32/api/mfapi/nf-mfapi-mfcreatedxgisurfacebuffer) 直接包装硬解表面。FFmpeg 的 `AV_FRAME_DATA_DOVI_RPU_BUFFER` 包含逐帧 RPU 数据。本次 FFmpeg 版本返回的负载保留防竞争字节，不含 HEVC 头。用 NAL 62 的两字节头 7C 01 及去除防竞争字节后的负载，按 SDK mfapi.h 约定构造 `MFSampleExtension_ForwardedDecodeUnits`。这只覆盖本样片的单层、单 RPU 形式。
4. 视频样本和内层 NAL 样本都写入同一显示时间戳。观察到零时间戳首帧输出全零。实验将两者在扩展内统一加一个 100 ns 的时钟单位，记录结果时扣回。对照组也平移其所有转交单元，保留原来的顺序和时间差。这个处理只在当前版本验证过。

## Windows 实测

Windows x64，FFmpegInteropX.UWP.FFmpeg 8.1.2，Dolby Vision Extensions 2.20503.802.0，HEVC Main 10，Profile 5 兼容 ID 0，3840 × 1920，23.976 fps。使用本机固定样片，原片、片名及文件摘要留在私有目录。

| 输出 | 本地单设备 | Emby 双设备 | 系统解码 | 对照差异 |
| --- | ---: | ---: | ---: | --- |
| BGRA8，sRGB / BT.709 | 720 帧 | 720 帧 | 720 帧 | 采样差异 0 帧，最大相对时间差 0 |
| RGB10，PQ / BT.2020 | 720 帧 | 720 帧 | 720 帧 | 采样差异 0 帧，最大相对时间差 0 |

两次 Emby 请求均收到 206，每组有 720 个不同的采样指纹。约 30 秒素材在双设备组离线处理耗时分别约 17.6 秒和 17.4 秒，含进程启动和同步 GPU 读回，不能据此承诺逐帧实时性能。48 帧复跑也通过。另用 DV8 验证入口会拒绝非目标输入。

**保留的反例**

- 不传 RPU，或只省略内层时间戳，在此扩展版本上 API 均可返回成功，但各自前 8 帧采样全零。实验要求这两组对照与正常结果存在差异，不要求新版本复制黑帧故障。
- 从零开始的同码流 MP4 未加偏移时首帧全零，加一个时钟单位后首帧也与 MKV 对齐。直接从非零时间开始的样片会掩盖该问题。
- 调查时在独立进程用 `IMFVideoProcessorControl3::SetOutputDevice` 传入 IDXGIOutput，曾在本机 DolbyVisionPlugin.dll 内出现访问冲突。最终路径无需调用此接口，也没有手工连接 Dolby 应用服务。不能把选配接口当作安全的运行时探测方式。

## 如果接入 Noira

- [VideoDecoder](../../../src/NoiraPlayer.Native/Media/VideoDecoder.cpp) 仍按现有规则拒绝纯 DV5。实验复用配置解析、读取、解封装和共享设备实现，独立建解码器，不调用生产 VideoDecoder 或 PlaybackGraph。正式集成时只在选中 DV5 且设备协商成功后放行。保留同一 AVFrame 的 RPU、时间戳、纹理及数组切片，跨线程时持有所有权。不能只传当前的元数据存在标志。
- 建议在渲染设备等到解码栅栏后执行扩展，再把 RGB 纹理交给 [DxDeviceResources](../../../src/NoiraPlayer.Native/DxDeviceResources.cpp)。格式、尺寸相同时才可直接复制。其他场景需验证缩放、宽高比、字幕混合、色彩空间及 HDR 信令。避免把 RGB 再当作 P010 或重复做 HDR 映射。探针的同步读回不应进入产品。
- 本次只验证视频纹理。未测试最终屏幕呈现、Dolby Vision HDMI 输出、色彩校准、音画同步、seek、切集、断线恢复、暂停唤醒或设备重建。进入产品前还应覆盖无扩展和协商失败，验证清空旧 RPU 与释放纹理后才可复用切片。不能在失败时把纯 DV5 当成普通 HDR10 播放。

## Xbox 可行性

**本探针只做 Windows 本机运行和应用容器链接检查。Xbox 实测使用独立应用包。** `WINAPI_FAMILY_APP` 与 `/APPCONTAINER` 可编译、链接探针及复用的原生源码。Windows SDK 的 SupportedAPIs-x64.xml 列出了 MFTEnumEx、MFCreateDXGIDeviceManager 和 MFCreateDXGISurfaceBuffer。应用[清单](../../../src/NoiraPlayer.App/Package.appxmanifest)已有 hevcPlayback。微软的 [Xbox 4K 播放说明](https://learn.microsoft.com/en-us/windows/uwp/audio-video-camera/hevc-xbox)讨论 HEVC、HDR10 和显示模式，没有保证任意应用可调用该 Dolby 效果。两个扩展配置属性的文档标注桌面应用，不能由 Windows 编译结果推导 Xbox 可用性。

[Energy 1.0.409 发布说明](https://www.reddit.com/r/EnergyMediaPlayer/comments/1ylna2f/energy_media_player_10409_now_available/)把 FFmpeg 配合 Dolby 扩展列为 Windows 实验功能，同时提及 Xbox 的扩展诊断。两端实现是否相同没有得到证实。

Xbox 已完成双设备路径、HDR10 输出、同帧颜色与回跳验证，见 [Xbox 实测和复跑](Xbox.md)。仍需单独验证缺少扩展的设备、SDR 电视、暂停唤醒、长片和网络输入。原生 Dolby Vision HDMI 输出未验证。
