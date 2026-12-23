<p align="center">
  <img src="src/NoiraPlayer.App/Assets/Square150x150Logo.png" width="88" height="88" alt="">
</p>
<h1 align="center">Noira</h1>
<p align="center">为 Xbox 和 Windows 打造的 Emby 客户端，优先适配电视和手柄。</p>
<p align="center">
  <a href="README.md">English</a> ·
  <a href="docs/README.md">项目文档</a> ·
  <a href="https://github.com/p0page/noira-player/issues">问题反馈</a>
</p>

在电视上浏览自己的媒体库，查看下一集，或接着看在其他设备上没看完的电影。Noira 从 Emby 读取观看记录，并将新的播放进度同步到服务器。

> **1.0 候选版** · 尚未通过商店认证。界面仅支持简体中文和英语，可在账户菜单切换。Xbox 实机、HDR10 和音频仍待验证。

## 开始使用

准备一个可访问的 Emby 兼容服务器和对应的账号。默认使用 HTTPS，也支持用户指定的 HTTP 地址。登录前从地址栏按上，再按 A 或 Enter 打开语言列表。

- 未指定协议和端口时，局域网 IP、短主机名和以 `.local` 或 `.lan` 结尾的主机名默认使用 HTTPS 8920。其他域名默认使用 HTTPS 443。
- 地址栏未编辑时按下进入协议行，左右移动后按 A 选择协议。切换到 HTTP 时建议端口为 8096，手填端口保持不变。HTTP 不加密传输，请仅在可信网络使用。
- 也可输入带端口的地址或完整网址，例如 `nas:8097` 或 `https://media.example.org/emby`。完整网址遵循原协议、端口和路径。

影片、海报和可选的播放版本均由服务器提供。打开演职人员资料时，如果 Emby 缺少头像或简介，应用会尝试按公开人物编号从维基媒体补全。作品列表只显示当前账号能访问的内容。详见[隐私说明](docs/store/privacy.md)。

音频按音轨和设备自动选择 48 kHz 双声道、5.1 或 7.1 PCM。设备只报告双声道或布局未知时输出双声道。暂不支持压缩音频码流直通。

| 浏览操作 | Xbox 手柄 | 键盘 |
| --- | --- | --- |
| 移动焦点 | 十字键或左摇杆 | 方向键 |
| 循环切换首页、媒体库、收藏 | LB / RB | Page Up / Page Down |
| 确认 | A | Enter |
| 返回 | B | Esc |

选择顶栏右侧的**服务器名称**打开星轨。上下选择，按 **A** 或 **Enter** 切换。按 **Y** 添加服务器，可选择「添加并切换」或「仅保存」。按 **X** 管理选中的账号，支持重命名、重新登录和移除。使用同一设备的人可以直接进入已保存的账号。

在顶栏左右移动即可切换首页、媒体库和收藏。切回时优先显示本次登录已加载的内容。想主动刷新首页时，在已选中的「首页」上按 **A** 或 **Enter**。

在首页的「继续观看」中，左右每次切换一部影片，按 **A** 或 **Enter** 续播。按手柄 **X**、键盘 **I** 或点击 **ⓘ** 可进入详情页，选择片源、音轨和字幕。如果影片提供章节，还可以直接跳转。你也可以搜索媒体库、收藏影片或标记已看。

电视剧可在详情页打开「选集」，切换季和集。服务器提供剧名和季集信息时，「继续观看」会同时显示剧名和当前单集。

播放时，控制栏隐藏后可以直接操作。

| 播放操作 | Xbox 手柄 | 键盘 |
| --- | --- | --- |
| 暂停或继续 | A | 空格或 Enter |
| 后退或快进 10 秒 | 轻按十字键左右、轻推左摇杆左右，或 LB / RB | 轻按左右方向键 |
| 预览目标时间 | 按住十字键左右，或持续横推左摇杆 | 长按左右方向键，或 Shift + 左右方向键 |
| 确认或取消预览 | A / B | Enter / Esc |
| 显示控制栏 | X、十字键上下或左摇杆上下 | X 或上下方向键 |
| 收起控制栏 | B 或 X | Esc 或 X |
| 打开播放选项 | 菜单键 | M |

**控制栏隐藏时**，左右跳转只显示一条小进度条。长按时预览逐档加速，松开后停在目标时间。每次重新按下都从每步 2 秒开始，按 A 或 Enter 确认后才跳转。

**控制栏显示时**，十字键和左摇杆遵循同一套导航。左右选择按钮，按上进入进度条，左右每步调整 5 秒。按 A 或 Enter 立即跳转，停留 1.8 秒后也会自动提交。按下返回原按钮，放弃尚未提交的调整。按 B 或 Esc 收起控制栏，未提交的调整一并取消。正常播放时，控制栏闲置 5 秒后自动隐藏。

## 在 Windows 上构建和运行

以下命令适用于本机 Windows x64 环境。部署到 Xbox 需要单独操作。

### 开发环境

- Windows 10 内部版本 19041 及以上，或 Windows 11。本机注册应用时请开启开发人员模式
- Visual Studio 2026，包含 UWP 开发工具、MSVC v145 和 Windows SDK 10.0.26100.0
- .NET SDK 10、Node.js 22.12 及以上版本和 npm

在仓库根目录打开 PowerShell，执行以下命令即可发布 Debug 版本、为当前用户注册应用并启动 Noira。注册时可能会关闭正在运行的 Noira。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Register-NoiraModernUwp.ps1 -Configuration Debug -Platform x64 -Launch
```

如果只需要编译，可以执行下面的命令。它不会注册或启动应用。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Build -Configuration Debug -Platform x64
```

构建脚本会还原 NuGet 依赖并打包前端。你也可以在 Visual Studio 中打开 [NoiraPlayer.sln](NoiraPlayer.sln)。

## 技术架构

Noira 在 WebView2 中运行基于 React 和 TypeScript 的浏览界面。按下播放键后，UWP 宿主会将片源、音轨、字幕和续播位置交给原生播放器。视频解码和画面输出均在 WebView2 之外完成。

| 模块 | 职责 |
| --- | --- |
| [Web](src/NoiraPlayer.Web/) | 登录、浏览、搜索、媒体详情与焦点导航 |
| [App](src/NoiraPlayer.App/) | C# 与 XAML 应用外壳、手柄输入、前端通信与播放控件 |
| [Core](src/NoiraPlayer.Core/) | Emby 接口模型、播放策略与会话管理 |
| [Native](src/NoiraPlayer.Native/) | 基于 C++/WinRT 的播放引擎，使用 FFmpeg、Direct3D 11 和 XAudio2 |

## 开发与验证

在仓库根目录运行核心模块和前端测试。

```powershell
dotnet test .\tests\NoiraPlayer.Core.Tests
npm --prefix .\src\NoiraPlayer.Web ci
npm --prefix .\src\NoiraPlayer.Web test
```

[开发流程](docs/development-workflow.md)介绍了 Native AOT 发布、本机注册以及 Debug 和 Release 检查。修改解码、渲染或音画同步逻辑时，请参阅[播放质量验证指南](docs/qa/playback-core-quality-validation.md)。

<details>
<summary>本机发布前检查</summary>

日常使用 `node tools/harness/run.mjs` [统一验收](tools/harness/README.md)。合并前 CutoverCheck 先检查 Release 再检查 Debug，并调用同一入口深测。PlaybackCheck 只做专项诊断。这些检查可能注册并启动应用，播放固定样本并产生观看进度。启用 Native AOT 时，IL2xxx 和 IL3xxx 警告会阻止发布。

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Check -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target Check -Configuration Release -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target PlaybackCheck -Configuration Debug -Platform x64
powershell -NoProfile -ExecutionPolicy Bypass -File .\tools\Build-Noira.ps1 -Target CutoverCheck -Platform x64
```

</details>

[反馈播放问题](https://github.com/p0page/noira-player/issues)时，请附上设备型号、提交版本、媒体格式和复现步骤。分享日志或截图前，请移除服务器地址、访问令牌及个人媒体库信息。

## 许可

Noira 是独立开源项目，采用 [GNU 通用公共许可证第 3 版或更新版本](LICENSE)（GPL-3.0-or-later）。FFmpeg 等第三方组件的许可信息见 [NOTICE.md](NOTICE.md)。本项目与 Emby 或 Microsoft 无隶属关系，相关商标归各自权利人所有。
